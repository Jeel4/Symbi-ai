# =============================================================================
# ai/chain.py — LangChain LCEL hint generation chain
# =============================================================================
#
# WHAT IS LANGCHAIN LCEL?
# LCEL = LangChain Expression Language.
# It lets you compose AI pipelines using the | (pipe) operator:
#
#   chain = prompt | llm | output_parser
#   result = chain.invoke({"question": "...", "code": "..."})
#
# This is far cleaner than manually building HTTP requests to Groq.
# LangChain handles: retries, streaming, prompt templating, output parsing.
#
# WHAT IS LANGGRAPH?
# LangGraph lets you define stateful multi-step AI workflows as a graph.
# We use it to implement the 3-step hint flow:
#
#   START → [generate_hint] → [check_hint_number] → END or [deepen_hint]
#
# Each node is a function. Edges are conditions. The graph decides
# which node to visit next based on state.
#
# INTERVIEW TIP: "I replaced manual Groq HTTP calls with a LangChain LCEL
# chain for cleaner prompt composition and output parsing. I also implemented
# the progressive hint logic as a LangGraph state machine, where each node
# represents a hint level and edges represent the condition 'should we go
# deeper or stop?'"

import os
import time
import logging
from dataclasses import dataclass
from typing import TypedDict, Literal
import re
import groq
import httpx
from langchain_groq import ChatGroq
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StrOutputParser
from langgraph.graph import StateGraph, END

logger = logging.getLogger(__name__)

# ── LLM Setup ─────────────────────────────────────────────────────────────────
# ChatGroq is LangChain's Groq integration.
# temperature=0.7: balanced creativity.
# max_tokens caps the reply length, which also caps what each request can
# cost. The prompts ask for short replies; these caps are the hard stop.
# A full answer needs more room than a hint, or it is cut off mid-sentence.
# We define two models — primary (large, high quality) and fallback (fast).

HINT_MAX_TOKENS   = 700
ANSWER_MAX_TOKENS = 1500


# ── Groq's own allowance ──────────────────────────────────────────────────────
# Groq limits each model to a number of requests per day and tells us, in the
# headers of every reply, how many are left and how long until the allowance
# is full again. We remember the latest values per model so the app can avoid
# starting a session it could not finish. The allowance refills steadily, so a
# value seen a while ago is a safe (low) estimate.
#
# Kept in memory: it starts empty after a restart, which just means "unknown".

_capacity: dict[str, dict] = {}

_DURATION_PART = re.compile(r'(\d+(?:\.\d+)?)(ms|h|m|s)')
_UNIT_SECONDS  = {'h': 3600, 'm': 60, 's': 1, 'ms': 0.001}


def _parse_duration(text: str) -> float:
    """Turns Groq's '4h48m0s', '14m24s' or '547ms' into seconds."""
    return sum(float(n) * _UNIT_SECONDS[u] for n, u in _DURATION_PART.findall(text or ''))


def _record_capacity(response: httpx.Response) -> None:
    """httpx hook: runs on every reply from Groq and notes the request allowance."""
    try:
        headers = response.headers
        if 'x-ratelimit-limit-requests' not in headers:
            return
        body  = response.request.content or b''
        match = re.search(rb'"model"\s*:\s*"([^"]+)"', body)
        if not match:
            return
        _capacity[match.group(1).decode()] = {
            'limit':         int(headers['x-ratelimit-limit-requests']),
            'remaining':     int(headers.get('x-ratelimit-remaining-requests', 0)),
            'reset_seconds': _parse_duration(headers.get('x-ratelimit-reset-requests', '')),
            'seen_at':       time.time(),
        }
    except Exception:
        # Never let bookkeeping break a hint request.
        pass


_http_client = httpx.Client(event_hooks={'response': [_record_capacity]}, timeout=60)


def groq_capacity() -> dict:
    """
    Best current estimate of Groq requests left across both models.
    Returns {'known': False} until a reply from Groq has been seen.
    """
    if not _capacity:
        return {'known': False}
    now, remaining, limit = time.time(), 0, 0
    for model in (PRIMARY_MODEL, FALLBACK_MODEL):
        seen = _capacity.get(model)
        if not seen:
            continue
        # The allowance refills evenly: `limit` requests come back per day.
        refilled = int((now - seen['seen_at']) * seen['limit'] / 86400)
        remaining += min(seen['limit'], seen['remaining'] + refilled)
        limit     += seen['limit']
    return {'known': limit > 0, 'requests_left': remaining, 'requests_limit': limit}


def _make_llm(model: str, temperature: float = 0.7,
              max_tokens: int = HINT_MAX_TOKENS) -> ChatGroq:
    return ChatGroq(
        model=model,
        temperature=temperature,
        max_tokens=max_tokens,
        api_key=os.environ.get("GROQ_API_KEY"),
        http_client=_http_client,
    )

PRIMARY_MODEL  = "openai/gpt-oss-120b"
FALLBACK_MODEL = "qwen/qwen3.8-27b"


# ── Prompt Templates ──────────────────────────────────────────────────────────
# ChatPromptTemplate.from_messages() creates a reusable template.
# {variable} placeholders are filled when chain.invoke() is called.
# "system" message sets the AI's role and constraints.
# "human" message is the actual user input.

HINT_PROMPTS = {
    1: ChatPromptTemplate.from_messages([
        ("system", """You are a friendly programming tutor giving the FIRST hint.
Give a conceptual hint only. Guide the student's thinking with a simple analogy.
Ask ONE guiding question. Be encouraging.
DO NOT provide the answer or any code solution.
Be brief and to the point: at most 80 words."""),
        ("human", "Question: {question}\n\nCode (if any):\n{code}\n\nProvide Hint 1:"),
    ]),
    2: ChatPromptTemplate.from_messages([
        ("system", """You are a helpful programming tutor giving the SECOND hint.
Give a strategic hint about the approach or algorithm.
Hint at relevant patterns without giving them away.
Ask ONE question about the next step.
DO NOT provide the answer or complete code.
Be brief and to the point: at most 120 words."""),
        ("human", "Question: {question}\n\nCode (if any):\n{code}\n\nPrevious hint given:\n{previous_hint}\n\nProvide Hint 2:"),
    ]),
    3: ChatPromptTemplate.from_messages([
        ("system", """You are a supportive programming tutor giving the THIRD and final hint.
Teach by analogy: show a short worked example of a SIMILAR BUT DIFFERENT problem
that uses the same technique, so the student can adapt it themselves.

Rules for the example:
- It must solve a different task from the student's question: different data,
  different goal and different variable names. Solving the student's own
  problem with the names changed does not count.
- Keep it short: at most 8 lines of code, in the student's language.
- Say in one sentence what the example does.

Then, in one or two sentences, tell the student which part of the example to
change to solve their own problem. Describe the change in words only: do not
write the replacement code, values or expressions for them.
You may add at most 2 common mistakes to avoid.

NEVER write code that solves the student's actual question, not even one line of it.
Be brief and to the point: at most 150 words outside the code."""),
        ("human", "Question: {question}\n\nCode (if any):\n{code}\n\nPrevious hints:\n{previous_hint}\n\nProvide Hint 3:"),
    ]),
    "answer": ChatPromptTemplate.from_messages([
        ("system", """You are a helpful programming tutor giving the complete solution.
Answer exactly what was asked, directly and to the point:
1. The core idea, in one or two sentences
2. ONE well-commented code solution (the simplest correct approach)
3. At most 3 common pitfalls, one line each
Do not add alternative approaches, extra variants, a recap or closing remarks.
Keep the text outside the code under 150 words."""),
        ("human", "Question: {question}\n\nCode (if any):\n{code}\n\nProvide the complete solution:"),
    ]),
}

# StrOutputParser extracts just the string content from the LLM response object
_parser = StrOutputParser()


# ── LCEL Chains ───────────────────────────────────────────────────────────────
def _build_chain(prompt: ChatPromptTemplate, llm: ChatGroq):
    """
    Builds a simple LCEL chain: prompt | llm
    The | operator is LangChain's pipe — output of left feeds into right.
    The model's message is returned whole (not parsed to a plain string),
    because it also carries the token counts for the request.
    """
    return prompt | llm


@dataclass
class HintResult:
    """What one hint request produced."""
    text:             str  = ""     # "" if every model failed
    response_time_ms: int  = 0
    tokens_in:        int  = 0      # tokens sent: instructions, question, code, earlier hints
    tokens_out:       int  = 0      # tokens received, including the model's reasoning
    model:            str  = ""
    rate_limited:     bool = False  # every model refused because the Groq allowance is used up
    retry_after:      int  = 0      # seconds until Groq says to try again, if it said

    @property
    def tokens_total(self) -> int:
        return self.tokens_in + self.tokens_out


def generate_hint_with_chain(
    question: str,
    code: str,
    hint_number: int,
    want_direct_answer: bool = False,
    previous_hint: str = "",
) -> HintResult:
    """
    Generates a hint using LangChain LCEL chain with timing and fallback.

    Returns a HintResult. Its text is "" if every model failed.

    WHY FALLBACK:
    If the primary 70B model fails (overloaded, rate-limited), we automatically
    retry with the smaller 8B model. This is called graceful degradation.
    The user gets a slightly lower quality hint rather than an error.
    """
    key = "answer" if want_direct_answer else min(hint_number, 3)
    prompt = HINT_PROMPTS[key]
    max_tokens = ANSWER_MAX_TOKENS if want_direct_answer else HINT_MAX_TOKENS

    inputs = {
        "question": question,
        "code": code or "No code provided.",
        "previous_hint": previous_hint or "None",
    }

    models       = [PRIMARY_MODEL, FALLBACK_MODEL]
    rate_limited = 0
    retry_after  = 0

    for model_name in models:
        try:
            start = time.time()
            llm   = _make_llm(model_name, max_tokens=max_tokens)
            chain = _build_chain(prompt, llm)
            message = chain.invoke(inputs)
            elapsed_ms = int((time.time() - start) * 1000)
            usage = getattr(message, "usage_metadata", None) or {}
            logger.info(f"LangChain chain: {model_name} responded in {elapsed_ms}ms")
            return HintResult(
                text=_parser.invoke(message).strip(),
                response_time_ms=elapsed_ms,
                tokens_in=int(usage.get("input_tokens") or 0),
                tokens_out=int(usage.get("output_tokens") or 0),
                model=model_name,
            )
        except groq.RateLimitError as e:
            # Groq's allowance for this model is used up for now.
            rate_limited += 1
            try:
                retry_after = max(retry_after, int(float(e.response.headers.get("retry-after", 0))))
            except (AttributeError, TypeError, ValueError):
                pass
            logger.error(f"Chain rate limited on {model_name}: {e}")
            continue
        except Exception as e:
            logger.error(f"Chain failed with {model_name}: {e}")
            continue

    # Both models failed. Return an empty hint so the caller can report the
    # failure instead of saving an error message as if it were a real hint.
    return HintResult(rate_limited=(rate_limited == len(models)), retry_after=retry_after)


# ── LangGraph: Progressive Hint State Machine ─────────────────────────────────
#
# LangGraph models our hint flow as a directed graph where:
# - State is a TypedDict (typed dictionary) shared between all nodes
# - Nodes are functions that read/write state
# - Edges decide which node runs next based on state values
#
# Graph structure:
#   START → generate_hint → should_continue → END
#                               ↓ (if more hints needed)
#                           generate_hint (next level)
#
# WHY THIS IS IMPRESSIVE:
# It makes the hint progression logic explicit, testable, and extensible.
# Adding a 4th hint level is just adding a new node — no if/else chains.

class HintState(TypedDict):
    """
    The shared state passed between all LangGraph nodes.
    Every field is readable and writable by every node.
    """
    question:          str
    code:              str
    hint_number:       int        # Current hint being generated (1, 2, or 3)
    max_hints:         int        # Maximum hints to generate (usually 3)
    want_direct_answer: bool
    hints_generated:   list[str]  # All hints generated so far
    current_hint:      str        # The hint just generated in this step
    response_time_ms:  int
    result:            HintResult | None   # Full outcome of this step, with token counts
    done:              bool       # True when we should stop


def hint_node(state: HintState) -> HintState:
    """
    LangGraph Node: generates one hint at the current hint_number.
    Reads state, calls LangChain chain, writes result back to state.
    """
    # Every earlier hint in this session, labelled, so the model can build on
    # them instead of repeating or contradicting them.
    previous = "\n\n".join(
        f"Hint {i}: {text}"
        for i, text in enumerate(state["hints_generated"], start=1)
    )

    result = generate_hint_with_chain(
        question=state["question"],
        code=state["code"],
        hint_number=state["hint_number"],
        want_direct_answer=state["want_direct_answer"],
        previous_hint=previous,
    )
    hint_text = result.text

    return {
        **state,
        "current_hint":      hint_text,
        "response_time_ms":  result.response_time_ms,
        "result":            result,
        "hints_generated":   state["hints_generated"] + ([hint_text] if hint_text else []),
        "done":              True,  # We generate one hint per invocation
    }


def should_continue(state: HintState) -> Literal["end"]:
    """
    LangGraph conditional edge: decides whether to continue or stop.
    Currently always ends after one hint (frontend controls progression).
    Extensible: could auto-generate all hints in one call if needed.
    """
    return "end"


def build_hint_graph() -> StateGraph:
    """
    Builds and compiles the LangGraph state machine.
    compile() validates the graph structure and returns a runnable object.
    """
    graph = StateGraph(HintState)

    # Add nodes
    graph.add_node("generate_hint", hint_node)

    # Set entry point
    graph.set_entry_point("generate_hint")

    # Add conditional edge
    graph.add_conditional_edges(
        "generate_hint",
        should_continue,
        {"end": END},
    )

    return graph.compile()


# Compile once at import time — reused on every request
hint_graph = build_hint_graph()


def run_hint_graph(
    question: str,
    code: str,
    hint_number: int,
    want_direct_answer: bool = False,
    previous_hints: list[str] | None = None,
) -> HintResult:
    """
    Public API: runs the LangGraph hint state machine.
    previous_hints: the hints already given in this session, oldest first.
    Returns a HintResult: the text, timing and token counts. Its text is ""
    if the AI call failed.
    """
    initial_state: HintState = {
        "question":           question,
        "code":               code,
        "hint_number":        hint_number,
        "max_hints":          3,
        "want_direct_answer": want_direct_answer,
        "hints_generated":    list(previous_hints or []),
        "current_hint":       "",
        "response_time_ms":   0,
        "result":             None,
        "done":               False,
    }

    final_state = hint_graph.invoke(initial_state)
    return final_state["result"] or HintResult()
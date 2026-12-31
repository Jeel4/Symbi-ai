// Stand-in for react-markdown in tests. The real package is published in a
// module format the test runner cannot load; rendering the raw text is enough
// to check what a page shows.
import React from 'react';

export default function ReactMarkdown({ children }) {
  return <div data-testid="markdown">{children}</div>;
}

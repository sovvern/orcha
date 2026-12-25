import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const plugins = [remarkGfm];

/** Agents can write any address. Only web pages open, and the real address shows when pointing at the link. */
const components: Components = {
  a: ({ href, children }) => (href?.startsWith("https://") ? <a href={href} title={href} target="_blank" rel="noreferrer">{children}</a> : <span title={href}>{children}</span>),
  // Never loaded: that would tell its owner that the message was read.
  img: ({ alt }) => <>{alt}</>,
  table: ({ children }) => <div className="table"><table>{children}</table></div>,
  pre: ({ children }) => <pre dir="ltr">{children}</pre>,
  p: ({ children }) => <p dir="auto">{children}</p>,
  li: ({ children }) => <li dir="auto">{children}</li>,
};

/** Agent text is untrusted. HTML in it is shown as text, never used. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={plugins} components={components}>{text}</ReactMarkdown>;
});

import "katex/dist/katex.min.css";
import ReactMarkdown from "react-markdown";
import { WIKI_REHYPE_PLUGINS, WIKI_REMARK_PLUGINS } from "../../content/wiki/markdown";
import { DiagramPageContext, DiagramSnapshot, WikiFence } from "./CompiledHastView";
import { DropReviewPreview } from "./DropReviewPreview";
import { ReviewMarkdownLink } from "./ReviewMarkdownLink";

export { DropReviewPreview };

export function ReviewMarkdownBody({
  body,
  currentId,
  diagrams,
}: {
  body: string;
  currentId: string;
  diagrams: Map<string, string>;
}) {
  return (
    <DiagramPageContext.Provider value={currentId}>
      <DiagramSnapshot.Provider value={diagrams}>
        <ReactMarkdown
          skipHtml
          remarkPlugins={WIKI_REMARK_PLUGINS}
          rehypePlugins={WIKI_REHYPE_PLUGINS}
          components={{
            pre: WikiFence,
            a: ({ href, children }) => (
              <ReviewMarkdownLink href={href} currentId={currentId}>
                {children}
              </ReviewMarkdownLink>
            ),
          }}
        >
          {body}
        </ReactMarkdown>
      </DiagramSnapshot.Provider>
    </DiagramPageContext.Provider>
  );
}

// 已修改（Coda Artifacts）：画字时给有批注、查找命中的那几个字拆段上底色。见 vendor/open-artifacts/CHANGES.md。
/**
 * Draws element text: the limited Markdown of the board (bold, italic,
 * code, `http(s)` links, bullet and numbered lists, typed arrows) parsed by
 * core's `parseRichText` into React elements.
 *
 * Lists hang by the widest top-level marker (`--wb-hang`, in `ch` of the
 * text's own font) so wrapped lines align under the text, not the marker.
 * Links open in a new tab when a click on them is meant to open them (see
 * `PassiveLink`). List items take their direction from their own
 * text (`dir="auto"`), so right-to-left items read and hang correctly.
 *
 * Coda Artifacts: stretches of the drawn words can be tinted (`marks`, see
 * said-pieces.ts), by cutting tokens into spans; each line's container says
 * where its words start (`data-wb-at`).
 */

import { memo, type ReactNode } from 'react';
import {
  DEFAULT_TEXT_PROFILE,
  textWidthInZeroChars,
  parseRichText,
  richTextLines,
  tokenWords,
  type InlineToken,
  type NestedTextBlock,
  type NestedTextList,
  type TextProfile,
} from '@openartifactsai/whiteboard-core';
import { boardLinkTarget } from './links.ts';
import { PassiveLink } from './PassiveLink.tsx';
import { saidPieces, type SaidRange } from './said-pieces.ts';
import { hangStyle, type PaperFont } from './style.ts';

/** What a line needs to be tinted: where its words start, and the tinted stretches. */
interface Tint {
  starts: ReadonlyMap<readonly InlineToken[], number>;
  marks: readonly SaidRange[];
}

/** One inline token's words, in the element that styles them. */
function Token({ token, body }: { token: InlineToken; body: ReactNode }): ReactNode {
  switch (token.kind) {
    case 'text':
      return body;
    case 'bold':
      return <strong>{body}</strong>;
    case 'italic':
      return <em>{body}</em>;
    case 'bolditalic':
      return (
        <strong>
          <em>{body}</em>
        </strong>
      );
    case 'code':
      return <code>{body}</code>;
    case 'link':
      return (
        <PassiveLink href={boardLinkTarget(token.href) ?? token.href} link={token.href} className="wb-text-link">
          {body}
        </PassiveLink>
      );
  }
}

/** A line of inline tokens (`<br>` keeps an empty line's height). */
function Spans({ spans, tint }: { spans: readonly InlineToken[]; tint: Tint }): ReactNode {
  if (spans.length === 0) return <br />;
  let at = tint.starts.get(spans) ?? 0;
  return spans.map((token, index) => {
    let body: ReactNode = token.text;
    if (tint.marks.length > 0) {
      const words = tokenWords(token);
      body = saidPieces(token.text, words, at, tint.marks)?.map((piece, n) =>
        piece.kinds ? (
          <span key={n} className="wb-said" data-kind={piece.kinds}>
            {piece.text}
          </span>
        ) : (
          piece.text
        ),
      ) ?? token.text;
      at += words.length;
    }
    return <Token key={index} token={token} body={body} />;
  });
}

/** A nested list. */
function List({ list, tint }: { list: NestedTextList<InlineToken[]>; tint: Tint }): ReactNode {
  const items = list.items.map((item) => (
    <li key={item.row} dir="auto" data-wb-at={tint.starts.get(item.text)}>
      <Spans spans={item.text} tint={tint} />
      {item.lists.map((nested, index) => (
        <List key={index} list={nested} tint={tint} />
      ))}
    </li>
  ));
  return list.kind === 'ol' ? <ol start={list.start}>{items}</ol> : <ul>{items}</ul>;
}

/** A top-level block: a paragraph line or a list. */
function Block({ block, tint }: { block: NestedTextBlock<InlineToken[]>; tint: Tint }): ReactNode {
  if (block.kind === 'p')
    return (
      <div data-wb-at={tint.starts.get(block.text)}>
        <Spans spans={block.text} tint={tint} />
      </div>
    );
  return <List list={block} tint={tint} />;
}

/** Props of {@link RichText}. */
export interface RichTextProps {
  /** The stored text (limited Markdown). */
  text: string;
  /** How the field treats its text (lists, marks); the block profile by default. */
  profile?: TextProfile | undefined;
  /** The font the text is set in, for the hanging indent of lists. */
  font?: PaperFont | undefined;
  /** Stretches of the drawn words to tint. */
  marks?: readonly SaidRange[] | undefined;
}

/** Element text drawn as rich text. */
export const RichText = memo(function RichText({ text, profile = DEFAULT_TEXT_PROFILE, font, marks }: RichTextProps) {
  const measureMark = font ? (sample: string) => textWidthInZeroChars(sample, font.px, font.weight) : undefined;
  const tree = parseRichText(text, profile, measureMark);
  // Where each line's words start: lines are joined by one `\n`, as `partText` does.
  let next = 0;
  const starts = new Map(
    richTextLines(tree).map((line) => {
      const at = next;
      next += line.reduce((length, token) => length + tokenWords(token).length, 1);
      return [line, at] as const;
    }),
  );
  const tint: Tint = { starts, marks: marks ?? [] };
  if (tree.kind === 'inline') return <Spans spans={tree.spans} tint={tint} />;
  if (tree.kind === 'lines')
    return (
      <>
        {tree.lines.map((spans, index) => (
          <div key={index} data-wb-at={starts.get(spans)}>
            <Spans spans={spans} tint={tint} />
          </div>
        ))}
        {tree.trailingNewline && (
          <div>
            <br />
          </div>
        )}
      </>
    );
  return (
    <div className="wb-lines" style={hangStyle(tree.hang)}>
      {tree.blocks.map((block, index) => (
        <Block key={index} block={block} tint={tint} />
      ))}
    </div>
  );
});

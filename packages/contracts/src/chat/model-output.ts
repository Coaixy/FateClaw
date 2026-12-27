// Only structured provider events may invoke tools. A provider can instead
// emit its internal delimiters as plain text, including across delta boundaries.
// The legacy log filter uses the same pattern in PostgreSQL. Keep word
// boundaries explicit because the two engines interpret \b differently.
export const TOOL_MARKUP_PATTERN = String.raw`(?:[<＜]|&lt;)\s*/?\s*(?:[|｜]+\s*(?:DSML|tool▁calls?▁(?:begin|end)|tool_calls?_(?:begin|end))|DSML[|｜]+|(?:tool|function)_calls?(?![a-z0-9_])|invoke\s+name\s*=)`;
const marker = new RegExp(TOOL_MARKUP_PATTERN, 'iu');

export function hasToolMarkup(text: string): boolean {
  return marker.test(text);
}

/** Delay only an unfinished tag prefix. Ordinary prose, including words like
 * DSML, arithmetic and Markdown tables, can stream without waiting for a line. */
export function publicTextStream() {
  let carry = '';
  let invalid = false;
  return {
    get invalid() {
      return invalid;
    },
    push(delta: string) {
      if (invalid) return '';
      const text = carry + delta;
      carry = '';
      const match = marker.exec(text);
      if (match) {
        invalid = true;
        return text.slice(0, match.index);
      }
      const start = Math.max(
        text.lastIndexOf('<'),
        text.lastIndexOf('＜'),
        text.lastIndexOf('&'),
      );
      if (start < 0) return text;
      const tail = text.slice(start);
      if (/^&(?:l(?:t)?)?$/i.test(tail)) {
        carry = tail;
      } else {
        const head = tail
          .replace(/^(?:[<＜]|&lt;)\s*\/?\s*/i, '')
          .toLowerCase();
        const prefix = head.replace(/^[|｜]+\s*/, '');
        if (
          [
            'dsml',
            'tool▁call▁begin',
            'tool▁call▁end',
            'tool▁calls▁begin',
            'tool▁calls▁end',
            'tool_call_begin',
            'tool_call_end',
            'tool_calls_begin',
            'tool_calls_end',
            'tool_call',
            'function_call',
            'invoke name=',
          ].some((token) => token.startsWith(prefix)) ||
          /^invoke\s+(?:n|na|nam|name\s*)?$/i.test(head)
        )
          carry = tail;
      }
      if (carry.length > 128) {
        invalid = true;
        carry = '';
        return text.slice(0, start);
      }
      return carry ? text.slice(0, start) : text;
    },
    finish() {
      const rest = carry;
      carry = '';
      return invalid ? '' : rest;
    },
  };
}

export const INVALID_OUTPUT_MESSAGE = '这次没能正常回复。请取回原问题后再试。';

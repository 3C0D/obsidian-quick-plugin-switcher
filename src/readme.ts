/** Prepare GitHub README URLs for Obsidian without turning HTML images into Markdown.
 * HTML must stay HTML: Markdown images inside <p>/<a> blocks render as literal text.
 * Obsidian's MarkdownRenderer remains responsible for sanitizing the resulting content.
 */
export function prepareGitHubReadme(
  content: string,
  repo: string,
  readmePath = 'README.md'
): string {
  const directory = readmePath.split('/').slice(0, -1).map(encodeURIComponent).join('/');
  const suffix = directory ? `${directory}/` : '';
  const rawBase = `https://raw.githubusercontent.com/${repo}/HEAD/${suffix}`;
  const pageBase = `https://github.com/${repo}/blob/HEAD/${suffix}`;

  const resolveUrl = (value: string, image: boolean): string => {
    // Leave anchors, protocol-relative URLs and all explicit schemes alone.
    // In particular, never turn mailto: or data: into repository paths.
    let url = value;
    if (url && !/^(?:#|\/\/|[a-z][a-z\d+.-]*:)/i.test(url)) {
      try {
        url = new URL(
          url,
          url.startsWith('/') ? 'https://github.com' : image ? rawBase : pageBase
        ).href;
      } catch {
        return value;
      }
    }
    if (image) {
      // GitHub's blob pages are HTML, not image responses. Also support its legacy raw URLs.
      url = url.replace(
        /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:blob|raw)\/(.+)$/i,
        'https://raw.githubusercontent.com/$1/$2'
      );
    }
    return url;
  };

  const rewriteProse = (text: string): string => {
    // Protect inline code as well as HTML tags from the Markdown destination pass.
    const protectedParts: string[] = [];
    const protect = (value: string): string => {
      const key = `\u0000QPS${protectedParts.length}\u0000`;
      protectedParts.push(value);
      return key;
    };
    text = text.replace(
      /(`+)([^`]|(?!\1)`)*?\1|<!--[\s\S]*?-->|<\/?[a-z][a-z\d-]*(?=\s|\/?>)(?:"[^"]*"|'[^']*'|[^'">])*>/gi,
      (tag) => {
        if (!tag.startsWith('<') || tag.startsWith('<!--')) return protect(tag);
        const rewritten = tag.replace(
          /(\s)(src|href|poster)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
          (
            _match,
            space: string,
            attr: string,
            equals: string,
            double: string | undefined,
            single: string | undefined,
            bare: string | undefined
          ): string => {
            const quote = double !== undefined ? '"' : single !== undefined ? "'" : '';
            const value = double ?? single ?? bare ?? '';
            return `${space}${attr}${equals}${quote}${resolveUrl(value, attr.toLowerCase() !== 'href')}${quote}`;
          }
        );
        return protect(rewritten);
      }
    );

    // Find link destinations, not complete links, so linked images work too.
    // Scan balanced parentheses rather than truncating URLs such as image_(dark).png.
    const opener = /(!?\[(?:\\.|[^\[\]\\])*\]|\])\(/g;
    let result = '';
    let copied = 0;
    let match: RegExpExecArray | null;
    while ((match = opener.exec(text))) {
      let start = opener.lastIndex;
      while (/\s/.test(text[start] ?? '') && start < text.length) start++;
      const angle = text[start] === '<';
      if (angle) start++;
      let end = start;
      let depth = 0;
      for (; end < text.length; end++) {
        const char = text[end];
        if (char === '\\') {
          end++;
          continue;
        }
        if (angle) {
          if (char === '>') break;
        } else {
          if (char === '(') depth++;
          if (char === ')') {
            if (depth === 0) break;
            depth--;
          }
          if (/\s/.test(char) && depth === 0) break;
        }
      }
      if (end >= text.length || depth !== 0) continue;
      const destination = text.slice(start, end);
      result +=
        text.slice(copied, start) + resolveUrl(destination, match[1].startsWith('!'));
      copied = end;
      opener.lastIndex = end;
    }
    text = result + text.slice(copied);

    // Reference definitions may be shared by ordinary links and images. Image
    // references need raw content; other references should keep GitHub navigation.
    const imageReferences = new Set<string>();
    const referenceKey = (label: string): string =>
      label.trim().replace(/\s+/g, ' ').toLowerCase();
    for (const image of text.matchAll(/!\[([^\]]*)\](?:\[([^\]]*)\])?(?!\()/g)) {
      imageReferences.add(referenceKey(image[2] || image[1]));
    }
    text = text.replace(
      /^( {0,3}\[([^\]]+)\]:[ \t]*)(?:<([^>]+)>|([^\s]+))/gm,
      (
        _match,
        prefix: string,
        label: string,
        angle: string | undefined,
        bare: string | undefined
      ): string => {
        const url = resolveUrl(
          angle ?? bare ?? '',
          imageReferences.has(referenceKey(label))
        );
        return prefix + (angle !== undefined ? `<${url}>` : url);
      }
    );
    return text.replace(
      /\u0000QPS(\d+)\u0000/g,
      (_match, index: string) => protectedParts[Number(index)]
    );
  };

  // Never rewrite README examples inside fenced code blocks (including HTML examples).
  const lines = content.split(/(?<=\n)/);
  let fence: { char: string; length: number } | undefined;
  let prose = '';
  let output = '';
  for (const line of lines) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)/);
    if (fence) {
      output += line;
      if (
        marker &&
        marker[1][0] === fence.char &&
        marker[1].length >= fence.length &&
        !marker[2].trim()
      )
        fence = undefined;
    } else if (marker) {
      output += rewriteProse(prose) + line;
      prose = '';
      fence = { char: marker[1][0], length: marker[1].length };
    } else {
      prose += line;
    }
  }
  return output + rewriteProse(prose);
}

import { Lexer } from './marked.esm.js';

function plain(tokens) {
  return tokens
    .map((token) => {
      const children = token.items || token.tokens;
      return children ? plain(children) : token.text || '';
    })
    .join('');
}

export function deliveryPreview(text) {
  const source = (text || '').trim();
  // Keep collapsed previews inexpensive, including deliveries with very long lines.
  const line = source.slice(0, 512).split(/[\r\n]/, 1)[0];
  let preview = line;
  try {
    preview = plain(Lexer.lex(line)).trim();
  } catch {
    // The caller escapes the excerpt, including this plain-text fallback.
  }
  const chars = Array.from(preview.replace(/\s+/g, ' '));
  if (!chars.length) return '交付记录';
  return chars.slice(0, 64).join('') + (chars.length > 64 || source.length > line.length ? '…' : '');
}

function add(parent, tag) {
  const node = document.createElement(tag);
  parent.append(node);
  return node;
}

function table(parent, token) {
  const scroll = add(parent, 'div');
  scroll.className = 'delivery-table';
  const grid = add(scroll, 'table');
  function row(section, cells, tag) {
    const tr = add(section, 'tr');
    for (const cell of cells) render(add(tr, tag), cell.tokens);
  }
  row(add(grid, 'thead'), token.header, 'th');
  const body = add(grid, 'tbody');
  for (const cells of token.rows) row(body, cells, 'td');
}

// Only construct known elements. Markdown URLs, HTML and code never become DOM attributes or markup.
function render(parent, tokens) {
  for (const token of tokens) {
    switch (token.type) {
      case 'space':
      case 'def':
        break;
      case 'heading':
        render(add(parent, 'h' + token.depth), token.tokens);
        break;
      case 'paragraph':
        render(add(parent, 'p'), token.tokens);
        break;
      case 'blockquote':
      case 'strong':
      case 'em':
      case 'del':
        render(add(parent, token.type), token.tokens);
        break;
      case 'br':
      case 'hr':
        add(parent, token.type);
        break;
      case 'list': {
        const list = add(parent, token.ordered ? 'ol' : 'ul');
        if (token.ordered) list.start = token.start;
        for (const item of token.items) {
          const li = add(list, 'li');
          if (item.task) li.className = 'delivery-task';
          render(li, item.tokens);
        }
        break;
      }
      case 'checkbox': {
        const mark = add(parent, 'span');
        mark.className = 'delivery-check';
        mark.setAttribute('role', 'img');
        mark.setAttribute('aria-label', token.checked ? '已完成' : '未完成');
        mark.textContent = token.checked ? '☑' : '☐';
        break;
      }
      case 'table':
        table(parent, token);
        break;
      case 'code':
        add(add(parent, 'pre'), 'code').textContent = token.text;
        break;
      case 'codespan':
        add(parent, 'code').textContent = token.text;
        break;
      case 'text':
      case 'image':
      case 'link':
        if (token.tokens) render(parent, token.tokens);
        else parent.append(token.text);
        break;
      default:
        parent.append(token.text ?? token.raw);
    }
  }
}

export function bindDelivery(section, text, showSource = false) {
  const body = section.lastElementChild;
  if (!body?.matches('div.details')) return;
  function show() {
    if (!section.open) return;
    section.removeEventListener('toggle', show);
    const formatted = document.createElement('div');
    formatted.className = 'delivery-markdown';
    try {
      const tokens = Lexer.lex(text);
      // Preserve indentation and blank lines in plain notes, which Markdown otherwise normalizes.
      const isPlain = tokens.every(
        (t) =>
          t.type === 'space' ||
          t.type === 'html' ||
          (t.type === 'paragraph' && t.tokens.every((s) => ['text', 'br', 'html'].includes(s.type))),
      );
      if (!isPlain) render(formatted, tokens);
      if (!formatted.hasChildNodes()) formatted.textContent = text;
    } catch {
      formatted.textContent = text;
    }
    const raw = document.createElement('div');
    raw.className = 'delivery-raw';
    raw.textContent = text;
    const toggle = document.createElement('button');
    toggle.className = 'delivery-source';
    toggle.type = 'button';
    toggle.textContent = '原文';
    toggle.setAttribute('aria-pressed', String(showSource));
    toggle.addEventListener('click', () => {
      const source = toggle.getAttribute('aria-pressed') !== 'true';
      toggle.setAttribute('aria-pressed', String(source));
      body.lastElementChild.replaceWith(source ? raw : formatted);
    });
    body.replaceChildren(toggle, showSource ? raw : formatted);
  }
  if (section.open) show();
  else section.addEventListener('toggle', show);
}

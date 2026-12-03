// Decluttering (owner, 22 Nov 2026): the shared menu button.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MenuButton } from '../ui/MenuButton';

describe('menu button', () => {
  it('shows one labelled button, closed, until it is pressed', () => {
    const html = renderToStaticMarkup(createElement(MenuButton, { label: 'Share', items: [{ label: 'Export…', onSelect: () => undefined }] }));
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('Share');
    expect(html).not.toContain('Export…');
  });
});

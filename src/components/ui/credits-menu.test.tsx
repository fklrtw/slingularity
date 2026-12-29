import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import packageJson from '../../../package.json' with { type: 'json' };
import { CreditsMenu } from './credits-menu';

describe('CreditsMenu', () => {
  it('renders correctly and calls onClose when clicking the close button', () => {
    const onClose = vi.fn();
    render(<CreditsMenu onClose={onClose} />);

    expect(screen.getByText('Credits & Licenses')).toBeDefined();
    expect(screen.getByText('fklrtw')).toBeDefined();
    expect(screen.getByText('Google Antigravity')).toBeDefined();
    expect(screen.getByText('Software Stack')).toBeDefined();

    const closeButton = screen.getByText('Close');
    fireEvent.click(closeButton);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose when clicking the overlay', () => {
    const onClose = vi.fn();
    render(<CreditsMenu onClose={onClose} />);

    const overlay = document.querySelector('.credits-overlay');
    expect(overlay).not.toBeNull();
    if (overlay) {
      fireEvent.click(overlay);
    }
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('contains links to required software', () => {
    render(<CreditsMenu onClose={() => {}} />);

    const links = screen.getAllByRole('link');
    const hrefs = links.map((link) => link.getAttribute('href'));

    expect(hrefs).toContain('https://react.dev');
    expect(hrefs).toContain('https://threejs.org');
    expect(hrefs).toContain('https://strudel.cc');
    expect(hrefs).toContain('https://antigravity.google');
  });

  it('displays the version from package.json', () => {
    render(<CreditsMenu onClose={() => {}} />);

    expect(screen.getByText(`v${packageJson.version} © 2026 Slingularity`)).toBeDefined();
  });
});

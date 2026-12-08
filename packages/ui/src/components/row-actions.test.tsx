import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RowActions } from '../index';

// jsdom has no <dialog> methods
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

describe('RowActions', () => {
  it('shows one three-dot button; pressing it lists the actions that apply, and choosing one runs it and closes', async () => {
    const resend = vi.fn();
    const disable = vi.fn(() => Promise.resolve());
    render(
      <RowActions
        title="Ibrahim Mikail"
        actions={[
          { label: 'Resend invitation', icon: 'send', onSelect: resend },
          { label: 'Disable', danger: true, onSelect: disable },
          { label: 'Enable', onSelect: vi.fn(), hidden: true },
        ]}
      />,
    );
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Actions: Ibrahim Mikail' }));
    expect(screen.getByRole('button', { name: 'Resend invitation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Disable' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enable' })).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Disable' }));
    });
    expect(disable).toHaveBeenCalledOnce();
    expect(resend).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Disable' })).toBeNull();
  });

  it('keeps the box open and says why when an action fails', async () => {
    render(
      <RowActions
        title="Row"
        actions={[{ label: 'Approve', onSelect: () => Promise.reject(new Error('Not allowed')) }]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Actions: Row' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    });
    expect(screen.getByText('Not allowed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
  });

  it('renders nothing when no action applies', () => {
    const { container } = render(
      <RowActions title="Row" actions={[{ label: 'X', onSelect: vi.fn(), hidden: true }]} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

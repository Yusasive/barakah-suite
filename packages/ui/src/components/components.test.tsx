import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  Alert,
  Button,
  Modal,
  Money,
  READ_ONLY_REASON,
  ReadOnlyProvider,
  StatusBadge,
  TextField,
  ToastProvider,
  useToast,
} from '../index';

describe('components', () => {
  it('a text field is labelled, and an error replaces the hint and is announced', () => {
    const { rerender } = render(<TextField label="Email" hint="We never share it" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAccessibleDescription('We never share it');
    expect(input).not.toHaveAttribute('aria-invalid');
    rerender(<TextField label="Email" hint="We never share it" error="Enter a valid email" />);
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription('Enter a valid email');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email');
    expect(screen.queryByText('We never share it')).toBeNull();
  });

  it('a loading button cannot be pressed again and says it is busy', () => {
    render(<Button loading>Save</Button>);
    const b = screen.getByRole('button', { name: 'Save' });
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute('aria-busy', 'true');
  });

  it('every status is a word as well as a colour, and an unknown one still reads', () => {
    render(
      <>
        <StatusBadge status="partially_paid" />
        <StatusBadge status="overdue" />
        <StatusBadge status="some_new_state" />
      </>,
    );
    expect(screen.getByText('Partially paid')).toHaveClass('badge-warning');
    expect(screen.getByText('Overdue')).toHaveClass('badge-danger');
    expect(screen.getByText('some new state')).toHaveClass('badge-neutral');
  });

  it('money shows naira, and a negative in the danger colour with a minus sign', () => {
    render(
      <>
        <Money kobo="123456" />
        <Money kobo="-500" />
        <Money kobo={null} />
      </>,
    );
    expect(screen.getByText('₦1,234.56')).toBeInTheDocument();
    expect(screen.getByText('-₦5.00')).toHaveStyle({ color: 'var(--danger-text)' });
  });

  it('warnings and errors are announced as alerts', () => {
    render(
      <>
        <Alert tone="danger">Bad</Alert>
        <Alert tone="info">Fine</Alert>
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Bad');
    expect(screen.getByRole('status')).toHaveTextContent('Fine');
  });

  it('a toast appears in a live region', () => {
    function Demo() {
      const toast = useToast();
      return <button onClick={() => toast('Saved')}>go</button>;
    }
    render(
      <ToastProvider>
        <Demo />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('go'));
    expect(screen.getByText('Saved')).toBeInTheDocument();
    expect(screen.getByText('Saved').closest('[aria-live]')).toHaveAttribute('aria-live', 'polite');
  });

  it('a confirmation fades on its own; an error stays until dismissed, and is shown once', () => {
    vi.useFakeTimers();
    function Demo() {
      const toast = useToast();
      return (
        <>
          <button onClick={() => toast('Saved')}>ok</button>
          <button onClick={() => toast('That did not work', 'danger')}>bad</button>
        </>
      );
    }
    render(
      <ToastProvider>
        <Demo />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('ok'));
    fireEvent.click(screen.getByText('bad'));
    fireEvent.click(screen.getByText('bad'));
    expect(screen.getAllByText('That did not work')).toHaveLength(1);
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('That did not work');
    fireEvent.click(screen.getByLabelText('Dismiss notification'));
    expect(screen.queryByText('That did not work')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('a toast raised while a modal is open is shown inside it, above its backdrop', () => {
    // jsdom has no modal dialogs: open it as a browser would
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.open = false;
    };
    function Demo() {
      const toast = useToast();
      return (
        <Modal open onClose={() => undefined} title="Edit">
          <button onClick={() => toast('That did not work', 'danger')}>bad</button>
        </Modal>
      );
    }
    render(
      <ToastProvider>
        <Demo />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('bad'));
    expect(screen.getByText('That did not work').closest('dialog')).not.toBeNull();
  });
});

describe('view-only (a lapsed subscription)', () => {
  it('fades and disables buttons that change things, and leaves reading ones alone', () => {
    render(
      <ReadOnlyProvider value>
        <Button>Save invoice</Button>
        <Button allowReadOnly>Export PDF</Button>
      </ReadOnlyProvider>,
    );
    const save = screen.getByRole('button', { name: 'Save invoice' });
    expect(save).toBeDisabled();
    expect(save.className).toContain('btn-locked');
    expect(save.getAttribute('title')).toBe(READ_ONLY_REASON);
    expect(screen.getByRole('button', { name: 'Export PDF' })).toBeEnabled();
  });
  it('does nothing when the company is not view-only, or on an exempt screen', () => {
    render(
      <ReadOnlyProvider value={false}>
        <Button>Pay now</Button>
      </ReadOnlyProvider>,
    );
    expect(screen.getByRole('button', { name: 'Pay now' })).toBeEnabled();
  });
});

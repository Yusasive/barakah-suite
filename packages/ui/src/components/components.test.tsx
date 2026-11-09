import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Alert, Button, Money, StatusBadge, TextField, ToastProvider, useToast } from '../index';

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
    expect(screen.getByText('Saved').parentElement).toHaveAttribute('aria-live', 'polite');
  });
});

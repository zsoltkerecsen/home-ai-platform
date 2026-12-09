import { useState } from 'react';
import type { RefObject } from 'react';
import { Button, Input, Label, OGDialog, OGDialogContent, OGDialogHeader, OGDialogTitle } from '@librechat/client';
import { errorMessage, useCreateInvite } from './api';

/** Lets the family admin make a registration link for a new member. */
export default function InviteDialog({
  open,
  onOpenChange,
  triggerRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const [email, setEmail] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const invite = useCreateInvite();

  const reset = (next: boolean) => {
    if (!next) {
      setEmail('');
      setLink(null);
      setCopied(false);
      invite.reset();
    }
    onOpenChange(next);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    invite.mutate(email, {
      onSuccess: (r) => {
        // The address the admin is using right now, so the link matches the current tunnel or domain.
        setLink(`${window.location.origin}/register?token=${r.token}`);
      },
    });
  };

  const copy = async () => {
    if (!link) return;
    await navigator.clipboard?.writeText(link).catch(() => undefined);
    setCopied(true);
  };

  return (
    <OGDialog open={open} onOpenChange={reset} triggerRef={triggerRef}>
      <OGDialogContent className="w-11/12 max-w-md" data-testid="homeai-invite-dialog">
        <OGDialogHeader>
          <OGDialogTitle>Invite a family member</OGDialogTitle>
        </OGDialogHeader>
        {link == null ? (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <Label htmlFor="homeai-invite-email">Their email address</Label>
            <Input
              id="homeai-invite-email"
              type="email"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
            />
            {invite.isError && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {errorMessage(invite.error)}
              </p>
            )}
            <Button type="submit" disabled={invite.isLoading || !email}>
              {invite.isLoading ? 'Creating…' : 'Create invite link'}
            </Button>
          </form>
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            <p>
              Send this link to <strong>{invite.data?.email}</strong>. It works once, for that email
              address, for {invite.data?.expiresInDays ?? 7} days. They choose their own password and
              set up two-step sign-in.
            </p>
            <Input readOnly value={link} data-testid="homeai-invite-link" onFocus={(e) => e.target.select()} />
            <div className="flex gap-2">
              <Button type="button" onClick={copy}>
                {copied ? 'Copied' : 'Copy link'}
              </Button>
              <Button type="button" variant="outline" onClick={() => { setLink(null); setEmail(''); invite.reset(); }}>
                Invite someone else
              </Button>
            </div>
            <p className="text-text-secondary text-xs">
              The link uses the address you are on now ({window.location.host}). If that address
              changes before they open it, make a new link.
            </p>
          </div>
        )}
      </OGDialogContent>
    </OGDialog>
  );
}

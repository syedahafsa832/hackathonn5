import { Notice } from './ui';

// Explains Google's unverified-app warning accurately for the send-only OAuth flow.
export default function GmailUnverifiedNotice() {
  return (
    <Notice tone="warning" title="Google may show an “app isn’t verified” warning">
      <p>
        tResolv's Gmail send-only OAuth request is still going through Google's verification process.
        If Google shows this warning, review the app name and requested access before deciding whether to continue.
      </p>
      <p style={{ marginTop: 6 }}>
        <strong>Requested Gmail access:</strong> send email only (<code>gmail.send</code>).
        tResolv receives incoming support messages through your forwarding address; this Google connection
        does not grant tResolv permission to read, modify, or delete your Gmail inbox.
      </p>
    </Notice>
  );
}

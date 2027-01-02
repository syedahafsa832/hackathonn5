import { useState } from 'react';
import EmailForwardingSetup from '../../components/EmailForwardingSetup';
import { gmailOAuthErrorMessage } from '../../components/gmailOAuthErrors';
import { bad, Notice, ok, Result, Section } from '../../components/ui';
import { Loaded, useAccount } from './shared';

export default function EmailTab({ brand, back }) {
  const account = useAccount();
  const [result, setResult] = useState(() => (back.gmailError ? bad(gmailOAuthErrorMessage(back.gmailError)) : back.gmailConnected ? ok('Gmail is connected for sending.') : null));
  return (
    <Section title="Support email" description="Forward customer emails to Luna, and let her reply from your own address.">
      <div className="stack">
        <Result value={result} onDismiss={() => setResult(null)} />
        <Loaded query={account} title="Email settings didn't load">
          {(a) => ((a.team_role ?? 'admin') === 'admin'
            ? <div className="panel panel-pad"><EmailForwardingSetup brandId={brand.id} returnTo="settings" /></div>
            : <Notice>Only admins can manage email connections. Ask an admin on your team to make changes.</Notice>)}
        </Loaded>
      </div>
    </Section>
  );
}

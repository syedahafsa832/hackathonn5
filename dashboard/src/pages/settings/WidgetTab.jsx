import { useState } from 'react';
import { API_BASE } from '../../api/connection';
import ChatWidget from '../../components/ChatWidget';
import { CopyButton, Field, Section } from '../../components/ui';

const UNSET = '#000000'; // the stored default, meaning no colour was chosen
const DEFAULT_ACCENT = '#06B6D4';

export default function WidgetTab({ brand }) {
  const saved = brand.primary_color && brand.primary_color !== UNSET ? brand.primary_color : DEFAULT_ACCENT;
  const [color, setColor] = useState(saved);
  const code = `<script>
  window.tResolvConfig = {
    brandId:    "${brand.id}",
    botName:    "Luna",
    brandLabel: "AI Support"${color !== saved ? `,\n    color:      "${color}"` : ''}
  };
</script>
<script src="${API_BASE}/widget.js" async></script>`;

  return (
    <Section title="Chat widget" description="Let customers chat with Luna on your store. She looks up orders, and refund or cancellation requests still come to you.">
      <div className="widget-setup">
        <ol className="guide">
          <li className="is-todo"><span className="guide-mark">1</span><h3>Choose your colour</h3><div className="guide-body"><Field label="Accent colour" hint="The preview updates as you choose."><input type="color" className="swatch" value={color} onChange={(e) => setColor(e.target.value)} /></Field></div></li>
          <li className="is-todo"><span className="guide-mark">2</span><h3>Copy this code</h3><div className="guide-body"><div className="copy-box" style={{ alignItems: 'flex-start' }}><code className="pre">{code}</code><CopyButton text={code} label="Copy code" /></div></div></li>
          <li className="is-todo"><span className="guide-mark">3</span><h3>Paste it into your theme</h3><div className="guide-body"><p>In Shopify, go to <strong>Online Store</strong>, then <strong>Themes</strong>, then <strong>Edit code</strong>. Open <strong>theme.liquid</strong> and paste it just before <code>{'</body>'}</code>.</p></div></li>
          <li className="is-todo"><span className="guide-mark">4</span><h3>Check your store</h3><div className="guide-body"><p>Open your store and look for the chat button. Conversations appear in your inbox.</p>
            <details className="disclosure" style={{ marginTop: 10 }}><summary>More options</summary><dl className="facts"><dt>botName</dt><dd>Name shown at the top of the chat</dd><dt>brandLabel</dt><dd>Line under the name</dd><dt>color</dt><dd>Accent colour</dd><dt>apiBase</dt><dd>Use a different server address. Most stores never need this.</dd></dl></details>
          </div></li>
        </ol>
        <div>
          <div className="field-label">Preview</div>
          <div className="widget-preview"><div className="widget-store" aria-hidden><strong>{brand.name}</strong><i /><i /><i /></div><ChatWidget brandId={brand.id} accentColor={color} /></div>
        </div>
      </div>
    </Section>
  );
}

function initialsFor(name, email) {
  const source = (name || '').trim() || (email || '').split('@')[0] || '?';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

// Quiet tints that keep people apart in a list. The same person always gets the same one.
const TINTS = [['#DDF1F4', '#0B4A55'], ['#F4EEDF', '#6B5420'], ['#E6EBF5', '#334E8C'], ['#E8EDEE', '#3F555C']];
const tintFor = (key) => TINTS[[...String(key || '')].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TINTS.length];

/** Luna, next to what she wrote. */
export const LunaAvatar = ({ size = 28 }) => <span className="avatar-luna" style={{ width: size, height: size }} aria-hidden />;

/**
 * Avatar with an image if avatarUrl is set, otherwise initials.
 */
export default function Avatar({ name, email, avatarUrl, size = 32 }) {
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name || email || 'Profile'}
        style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
      />
    );
  }
  const [background, color] = tintFor(email || name);
  return <span className="avatar" title={name || email} style={{ width: size, height: size, fontSize: Math.round(size * 0.38), background, color }}>{initialsFor(name, email)}</span>;
}

function initialsFor(name, email) {
  const source = (name || '').trim() || (email || '').split('@')[0] || '?';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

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
  return (
    <div
      title={name || email}
      style={{
        width: size, height: size, borderRadius: '50%', flexShrink: 0,
        background: '#E3E8ED', color: '#334155', display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontWeight: 600, fontSize: Math.round(size * 0.4), letterSpacing: '-0.02em',
      }}
    >
      {initialsFor(name, email)}
    </div>
  );
}

import Link from 'next/link'

export default function NotFound() {
  return (
    <main style={{ padding: 24, fontFamily: 'ui-monospace, monospace', color: '#0f172a' }}>
      <h1 style={{ fontSize: 18, fontWeight: 700 }}>Page not found</h1>
      <p style={{ marginTop: 8, color: '#475569' }}>That address is not part of Tranzactra.</p>
      <p style={{ marginTop: 12 }}>
        <Link href="/" style={{ color: '#0369a1', textDecoration: 'underline' }}>
          Back to Tranzactra
        </Link>
      </p>
    </main>
  )
}

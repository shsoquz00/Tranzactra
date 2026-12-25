import QRCode from 'qrcode'
import { keccak256, toHex, type Address, type Hex } from 'viem'
import { buildTxExplorerUrl } from '@/onchain-facts'

export interface PaystubData {
  chainId: number
  chainName: string
  txHash: Hex
  blockNumber: number
  /** Block time, ISO 8601 UTC. */
  paidAt: string
  employer: Address
  employee: Address
  token: Address
  symbol: string
  /** Amount as a plain decimal string. */
  amount: string
  /** The batch payment contract that made the transfer. */
  paymentContract: Address
}

/** Fixed key order, so the same facts always give the same fingerprint. */
export function canonicalJson(d: PaystubData): string {
  const ordered: Record<string, string | number> = {}
  for (const key of Object.keys(d).sort() as Array<keyof PaystubData>) ordered[key] = d[key]
  return JSON.stringify(ordered)
}

/** Keccak-256 of the canonical paystub facts. Anyone can recompute it from the transaction on the explorer. */
export const fingerprint = (d: PaystubData): Hex => keccak256(toHex(canonicalJson(d)))

/** The text an employee can sign to attest that they requested this paystub. */
export const signingMessage = (d: PaystubData, fp: Hex) =>
  `Arc paystub\nFingerprint: ${fp}\nEmployee: ${d.employee}\nEmployer: ${d.employer}\nAmount: ${d.amount} ${d.symbol}\nTransaction: ${d.txHash}`

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

/** A self-contained printable paystub with a QR code that opens the transaction on the Arc explorer. */
export async function paystubHtml(d: PaystubData, signature?: { signer: Address; signature: Hex }): Promise<string> {
  const fp = fingerprint(d)
  const url = buildTxExplorerUrl(d.chainId, d.txHash)
  const qr = await QRCode.toString(url, { type: 'svg', margin: 1, width: 180, color: { dark: '#0f172a', light: '#ffffff' } })
  const when = new Date(d.paidAt)
  return `<!doctype html><html><head><meta charset="utf-8"><title>Paystub ${esc(d.txHash.slice(0, 10))}</title><style>
body{font:14px/1.5 system-ui,sans-serif;color:#0f172a;margin:0;background:#fff}main{max-width:720px;margin:32px auto;padding:0 24px}
h1{font-size:22px;margin:0}.sub{color:#475569;margin:2px 0 20px}.card{border:1px solid #e2e8f0;border-radius:16px;padding:20px;background:#f8fafc}
.amount{font-size:32px;font-weight:700;color:#0369a1;margin:4px 0 16px}dl{display:grid;grid-template-columns:150px 1fr;gap:8px 16px;margin:0}dt{color:#64748b}dd{margin:0;word-break:break-all}
.mono{font:12px ui-monospace,monospace}.row{display:flex;gap:20px;align-items:flex-start;margin-top:20px}.qr{flex:none;text-align:center;font-size:11px;color:#64748b}
.note{margin-top:20px;font-size:12px;color:#475569}pre{background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:10px;white-space:pre-wrap;word-break:break-all;font-size:11px}
@media print{body{background:#fff}.card{border-color:#cbd5e1}}
</style></head><body><main>
<h1>Verifiable paystub</h1><p class="sub">Proof of an onchain payment on ${esc(d.chainName)}</p>
<div class="card"><div>Net payment</div><div class="amount">${esc(d.amount)} ${esc(d.symbol)}</div>
<dl><dt>Paid on</dt><dd>${esc(when.toUTCString())}</dd>
<dt>Employee wallet</dt><dd class="mono">${esc(d.employee)}</dd>
<dt>Employer wallet</dt><dd class="mono">${esc(d.employer)}</dd>
<dt>Transaction</dt><dd class="mono">${esc(d.txHash)}</dd>
<dt>Block</dt><dd>${d.blockNumber}</dd>
<dt>Fingerprint</dt><dd class="mono">${esc(fp)}</dd>
${signature ? `<dt>Signed by</dt><dd class="mono">${esc(signature.signer)}</dd><dt>Signature</dt><dd class="mono">${esc(signature.signature)}</dd>` : ''}
</dl>
<div class="row"><div class="qr">${qr}<div>Scan to verify on the Arc explorer</div></div>
<div class="note"><strong>How to verify.</strong> Open the link in the QR code and check that the transaction paid ${esc(d.amount)} ${esc(d.symbol)} from the employer wallet to the employee wallet on the date shown. The fingerprint is the Keccak-256 hash of the facts below, so any change to them changes the fingerprint.${signature ? ' The employee also signed a message containing the fingerprint with their wallet (EIP-191).' : ''}<br><br><a href="${esc(url)}">${esc(url)}</a></div></div></div>
<p class="note">Facts covered by the fingerprint:</p><pre>${esc(canonicalJson(d))}</pre>
<p class="note">This document proves that a payment happened. It is not a tax document and states no employment terms.</p>
</main></body></html>`
}

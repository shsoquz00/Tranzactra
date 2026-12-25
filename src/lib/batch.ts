import { isAddress, type Address } from 'viem'
import { STABLE_DECIMALS } from '@/lib/networks'
import { parseUnitsExact } from '@/onchain-money'

export const MAX_BATCH_RECIPIENTS = 100

/** One editable line of the recipient table. Every field is the raw text the user typed. */
export interface PayRow {
  id: string
  name: string
  address: string
  role: string
  amount: string
}

/** A row after validation. `empty` rows are ignored entirely; other rows must be fully valid to be paid. */
export interface CheckedRow {
  row: PayRow
  empty: boolean
  address?: Address
  amount?: bigint
  addressError?: string
  amountError?: string
  /** Same address already appears on an earlier row. Allowed, but flagged. */
  duplicate: boolean
}

export type ImportedRow = Omit<PayRow, 'id'>

const newId = () => crypto.randomUUID()

export function emptyRow(partial: Partial<ImportedRow> = {}): PayRow {
  return { id: newId(), name: '', address: '', role: '', amount: '', ...partial }
}

/** Parse a decimal amount with up to the token's decimals. Returns null for anything else or for zero. */
export function parseAmount(text: string): bigint | null {
  const cleaned = text.trim().replace(/[$,\s]/g, '')
  if (!/^\d*\.?\d+$|^\d+\.?$/.test(cleaned)) return null
  try {
    const value = parseUnitsExact(cleaned, STABLE_DECIMALS)
    return value > 0n ? value : null
  } catch {
    return null
  }
}

export function checkRows(rows: readonly PayRow[]): CheckedRow[] {
  const seen = new Set<string>()
  return rows.map((row) => {
    const address = row.address.trim()
    const amount = row.amount.trim()
    const empty = !row.name.trim() && !address && !row.role.trim() && !amount
    const checked: CheckedRow = { row, empty, duplicate: false }
    if (empty) return checked

    if (!address) checked.addressError = 'Wallet address is required'
    else if (!isAddress(address, { strict: false })) checked.addressError = 'Not a valid wallet address'
    else {
      checked.address = address
      const key = address.toLowerCase()
      if (seen.has(key)) checked.duplicate = true
      seen.add(key)
    }

    if (!amount) checked.amountError = 'Amount is required'
    else {
      const parsed = parseAmount(amount)
      if (parsed === null) checked.amountError = 'Invalid amount (up to 6 decimals, above 0)'
      else checked.amount = parsed
    }
    return checked
  })
}

export const isPayable = (c: CheckedRow): c is CheckedRow & { address: Address; amount: bigint } =>
  !c.empty && c.address !== undefined && c.amount !== undefined && !c.addressError && !c.amountError

// ---- Import (paste or CSV) ----------------------------------------------------------------------------------

type Field = keyof ImportedRow

const HEADERS: Record<Field, RegExp> = {
  name: /^(employee\s*name|employee|full\s*name|name)$/i,
  address: /^(wallet(\s*address)?|address|recipient)$/i,
  role: /^(job\s*title|job|title|role|position)$/i,
  amount: /^(payment\s*amount|amount|salary|payment|pay)$/i,
}

/** Split one CSV/TSV line into cells, honouring double quotes. */
function splitCells(line: string): string[] {
  const delimiter = line.includes('\t') ? '\t' : !line.includes(',') && line.includes(';') ? ';' : ','
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"'
        i++
      } else quoted = !quoted
    } else if (ch === delimiter && !quoted) {
      cells.push(current)
      current = ''
    } else current += ch
  }
  cells.push(current)
  const trimmed = cells.map((c) => c.trim())
  // "0xAddress 25.00" style lines have no delimiter at all.
  if (trimmed.length === 1 && /\s/.test(trimmed[0])) return trimmed[0].split(/\s+/)
  return trimmed
}

const looksLikeAddress = (cell: string) => /^0x/i.test(cell)
const looksLikeAmount = (cell: string) => /^[$]?\d[\d,]*\.?\d*$|^[$]?\.\d+$/.test(cell.trim())

/**
 * Turn pasted or uploaded text into table rows. A header row (Name, Address, Role, Amount in any order) maps columns by
 * name. Without one, each cell is classified: 0x... is the address, a number is the amount, and the first two other
 * cells are the name and the role. The legacy `address, amount` format therefore keeps working.
 */
export function parseImport(text: string): ImportedRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length === 0) return []

  const first = splitCells(lines[0])
  const mapping: Partial<Record<number, Field>> = {}
  first.forEach((cell, index) => {
    const field = (Object.keys(HEADERS) as Field[]).find((f) => HEADERS[f].test(cell.trim()))
    if (field) mapping[index] = field
  })
  const hasHeader = Object.keys(mapping).length >= 2 && !first.some(looksLikeAddress)
  const body = hasHeader ? lines.slice(1) : lines

  return body.map((line) => {
    const cells = splitCells(line)
    const row: ImportedRow = { name: '', address: '', role: '', amount: '' }
    if (hasHeader) {
      cells.forEach((cell, index) => {
        const field = mapping[index]
        if (field) row[field] = field === 'amount' ? cell.replace(/[$,\s]/g, '') : cell
      })
      return row
    }
    const texts: string[] = []
    for (const cell of cells) {
      if (!cell) continue
      if (!row.address && looksLikeAddress(cell)) row.address = cell
      else if (!row.amount && looksLikeAmount(cell)) row.amount = cell.replace(/[$,]/g, '')
      else texts.push(cell)
    }
    row.name = texts[0] ?? ''
    row.role = texts[1] ?? ''
    return row
  })
}

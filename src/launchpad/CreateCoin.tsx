'use client'

import { useMemo, useState } from 'react'
import { ImagePlus, Loader2 } from 'lucide-react'
import { ConnectKitButton } from 'connectkit'
import { erc20Abi, formatUnits, parseEventLogs, parseUnits, type Address } from 'viem'
import { useAccount, useConfig, useReadContract } from 'wagmi'
import { getPublicClient, getTransactionReceipt, readContract, writeContract } from 'wagmi/actions'
import { bufferedGas } from '@/lib/fees'
import { isUserRejection, runTx } from '@/lib/tx'
import { ApiError, uploadMetadata, useLpConfig } from './api'
import { LAUNCHPAD, LAUNCHPAD_CHAIN_ID, USDC_ADDRESS, USDC_DECIMALS, launchpadAbi } from './chain'
import { fmtUsdcRaw } from './format'
import { describeLaunchpadError } from './useTrade'

const field = 'min-h-11 w-full rounded-xl border border-sky-100 bg-white px-3 font-mono text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-sky-400'

export function CreateCoin({ onCreated }: { onCreated: (address: string) => void }) {
  const { address, isConnected } = useAccount()
  const config = useConfig()
  const lp = useLpConfig()
  const paused = useReadContract({ address: LAUNCHPAD, abi: launchpadAbi, functionName: 'launchesPaused', chainId: LAUNCHPAD_CHAIN_ID, query: { enabled: !!LAUNCHPAD } })
  const [name, setName] = useState('')
  const [symbol, setSymbol] = useState('')
  const [description, setDescription] = useState('')
  const [website, setWebsite] = useState('')
  const [twitter, setTwitter] = useState('')
  const [telegram, setTelegram] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [firstBuy, setFirstBuy] = useState('')
  const [status, setStatus] = useState<{ step: 'idle' | 'working' | 'error'; detail?: string; error?: string }>({ step: 'idle' })

  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file])
  const c = lp.data
  const createFee = c ? BigInt(c.createFee) : 0n
  // Largest first buy the early-buyer cap allows, from the same curve formula the contract uses.
  const maxFirstBuy = useMemo(() => {
    if (!c) return 0n
    const x = BigInt(c.virtualUsdc)
    const y = BigInt(c.virtualTokens)
    const cap = (BigInt(c.curveTokens) * BigInt(c.earlyCapBps)) / 10_000n
    const net = (x * cap) / (y - cap)
    const fee = BigInt(c.tradeFeeBps)
    return (net * 10_000n) / (10_000n - fee)
  }, [c])
  let firstBuyRaw = 0n
  try {
    firstBuyRaw = firstBuy && firstBuy !== '.' ? parseUnits(firstBuy, USDC_DECIMALS) : 0n
  } catch {
    firstBuyRaw = 0n
  }
  const usdcBal = useReadContract({ address: USDC_ADDRESS, abi: erc20Abi, functionName: 'balanceOf', args: [address as Address], chainId: LAUNCHPAD_CHAIN_ID, query: { enabled: !!address } })
  const total = createFee + firstBuyRaw

  const problem = ((): string | null => {
    if (!LAUNCHPAD) return 'The launchpad is not configured'
    if (paused.data) return 'New launches are paused'
    if (!name.trim()) return 'Give the coin a name'
    if (!/^[A-Za-z0-9$._-]{1,10}$/.test(symbol)) return 'Symbol: 1 to 10 letters or numbers'
    if (!file) return 'Add an image'
    if (c && file.size > c.maxImageBytes) return `Image must be under ${Math.floor(c.maxImageBytes / 1024)} KB`
    if (firstBuyRaw > maxFirstBuy) return `First buy is limited to ${fmtUsdcRaw(maxFirstBuy)} USDC`
    if (typeof usdcBal.data === 'bigint' && usdcBal.data < total) return 'Not enough USDC'
    return null
  })()

  const submit = async () => {
    if (problem || !address || !file || !LAUNCHPAD) return
    const lp: Address = LAUNCHPAD
    try {
      setStatus({ step: 'working', detail: 'Saving the image and description' })
      const form = new FormData()
      form.set('name', name.trim())
      form.set('symbol', symbol.trim())
      form.set('description', description.trim())
      form.set('website', website.trim())
      form.set('twitter', twitter.trim())
      form.set('telegram', telegram.trim())
      form.set('image', file)
      const meta = await uploadMetadata(form)

      const allowance = await readContract(config, { address: USDC_ADDRESS, abi: erc20Abi, functionName: 'allowance', args: [address, lp], chainId: LAUNCHPAD_CHAIN_ID })
      if (allowance < total) {
        setStatus({ step: 'working', detail: 'Approve the launch fee and first buy in your wallet (exactly this amount)' })
        await runTx(config, LAUNCHPAD_CHAIN_ID, (fx) => writeContract(config, { ...fx, address: USDC_ADDRESS, abi: erc20Abi, functionName: 'approve', args: [lp, total], chainId: LAUNCHPAD_CHAIN_ID }))
      }
      const call = { address: lp, abi: launchpadAbi, functionName: 'createToken', args: [name.trim(), symbol.trim(), meta.metadataURI, meta.metadataHash, firstBuyRaw] } as const
      const client = getPublicClient(config, { chainId: LAUNCHPAD_CHAIN_ID })
      setStatus({ step: 'working', detail: 'Checking the launch before you sign' })
      await client?.simulateContract({ ...call, account: address })
      setStatus({ step: 'working', detail: 'Confirm the launch in your wallet' })
      const hash = await runTx(config, LAUNCHPAD_CHAIN_ID, async (fx) => {
        const gas = await bufferedGas(() => client!.estimateContractGas({ ...call, account: address }))
        return writeContract(config, { ...fx, ...call, gas, chainId: LAUNCHPAD_CHAIN_ID })
      })
      const receipt = await getTransactionReceipt(config, { hash, chainId: LAUNCHPAD_CHAIN_ID })
      const created = parseEventLogs({ abi: launchpadAbi, logs: receipt.logs, eventName: 'TokenCreated' })[0]
      if (!created) throw new Error('The launch confirmed but the new coin address was not found. Check the Explore tab.')
      setStatus({ step: 'idle' })
      onCreated(created.args.token)
    } catch (error) {
      if (isUserRejection(error)) setStatus({ step: 'idle' })
      else setStatus({ step: 'error', error: error instanceof ApiError || (error instanceof Error && error.message.startsWith('The launch confirmed')) ? (error).message : describeLaunchpadError(error) })
    }
  }
  const working = status.step === 'working'

  return (
    <form onSubmit={(e) => { e.preventDefault(); void submit() }} className="glass-inner mx-auto max-w-xl space-y-3 p-4 font-mono">
      <h3 className="text-base font-bold text-slate-900">Launch a coin</h3>
      <p className="text-xs text-slate-600">A plain token with a fixed supply of 1 billion. No owner, no minting, no pause. It starts on a bonding curve and moves to a locked pool when the curve fills. Launch fee {c ? fmtUsdcRaw(createFee) : '…'} USDC, paid once.</p>

      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <label className="space-y-1 text-xs text-slate-600">Name<input value={name} maxLength={32} disabled={working} onChange={(e) => setName(e.target.value)} placeholder="Arc Cat" className={field} /></label>
        <label className="space-y-1 text-xs text-slate-600">Symbol<input value={symbol} maxLength={10} disabled={working} onChange={(e) => setSymbol(e.target.value.toUpperCase())} placeholder="ACAT" className={field} /></label>
      </div>
      <label className="block space-y-1 text-xs text-slate-600">Description (optional)<textarea value={description} maxLength={500} rows={3} disabled={working} onChange={(e) => setDescription(e.target.value)} className={`${field} py-2`} /></label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-xs text-slate-600">Website<input value={website} disabled={working} onChange={(e) => setWebsite(e.target.value)} placeholder="https://" className={field} /></label>
        <label className="space-y-1 text-xs text-slate-600">X link<input value={twitter} disabled={working} onChange={(e) => setTwitter(e.target.value)} placeholder="https://" className={field} /></label>
        <label className="space-y-1 text-xs text-slate-600">Telegram<input value={telegram} disabled={working} onChange={(e) => setTelegram(e.target.value)} placeholder="https://" className={field} /></label>
      </div>
      <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-sky-300 bg-white p-3 text-xs text-slate-600">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="Chosen coin" className="size-14 rounded-lg object-cover" />
        ) : <ImagePlus className="size-6 text-sky-600" aria-hidden />}
        <span>{file ? file.name : 'Choose an image (PNG, JPEG, GIF or WebP, up to 256 KB)'}</span>
        <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" disabled={working} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="sr-only" />
      </label>
      <label className="block space-y-1 text-xs text-slate-600">First buy in USDC (optional, up to {c ? fmtUsdcRaw(maxFirstBuy) : '…'})
        <input inputMode="decimal" value={firstBuy} disabled={working} onChange={(e) => { if (/^\d*\.?\d*$/.test(e.target.value)) setFirstBuy(e.target.value) }} placeholder="0" className={field} />
      </label>
      <p className="text-[11px] text-slate-500">You pay {fmtUsdcRaw(total)} USDC in total{typeof usdcBal.data === 'bigint' ? ` (balance ${formatUnits(usdcBal.data, USDC_DECIMALS)})` : ''}. The first minute limits how much one wallet can buy, which is why the first buy is capped.</p>

      {working && <p className="flex items-center gap-2 text-xs text-slate-600" aria-live="polite"><Loader2 className="size-4 animate-spin" aria-hidden /> {status.detail}</p>}
      {status.step === 'error' && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-800">{status.error}</p>}
      {!isConnected ? (
        <ConnectKitButton.Custom>{({ show }) => <button type="button" onClick={show} className="btn-primary w-full">Connect Wallet</button>}</ConnectKitButton.Custom>
      ) : (
        <button type="submit" disabled={!!problem || working} className="btn-primary w-full">{working ? 'Working' : (problem ?? 'Launch coin')}</button>
      )}
    </form>
  )
}

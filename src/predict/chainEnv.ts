import { resolvePredictChain } from './chainConfig'

// Next.js only inlines `process.env.NEXT_PUBLIC_*` when each variable is named in full, so they are listed one by one.
const env = {
  NEXT_PUBLIC_PREDICT_CHAIN_ID: process.env.NEXT_PUBLIC_PREDICT_CHAIN_ID,
  NEXT_PUBLIC_PREDICT_NETWORK_NAME: process.env.NEXT_PUBLIC_PREDICT_NETWORK_NAME,
  NEXT_PUBLIC_PREDICT_RPC_URL: process.env.NEXT_PUBLIC_PREDICT_RPC_URL,
  NEXT_PUBLIC_PREDICT_USDC_ADDRESS: process.env.NEXT_PUBLIC_PREDICT_USDC_ADDRESS,
  NEXT_PUBLIC_PREDICT_USDC_DECIMALS: process.env.NEXT_PUBLIC_PREDICT_USDC_DECIMALS,
  NEXT_PUBLIC_PREDICT_EXPLORER_URL: process.env.NEXT_PUBLIC_PREDICT_EXPLORER_URL,
  NEXT_PUBLIC_PREDICT_ESCROW_ADDRESS: process.env.NEXT_PUBLIC_PREDICT_ESCROW_ADDRESS,
  NEXT_PUBLIC_PREDICT_ESCROW_DEPLOY_BLOCK: process.env.NEXT_PUBLIC_PREDICT_ESCROW_DEPLOY_BLOCK,
}

/** Browser view of the chain settings, read from the NEXT_PUBLIC_PREDICT_* variables. */
export const predictChain = resolvePredictChain(env, 'NEXT_PUBLIC_')

/// <reference types="vite/client" />

/** The build-time variables the app reads (see BUILD_ENV in src/config/chain-config.ts). All are optional text. */
interface ImportMetaEnv {
  readonly VITE_USERNAME_REGISTRY_ADDRESS?: string
  readonly VITE_ESCROW_ADDRESS?: string
  readonly VITE_ESCROW_V2_ADDRESS?: string
  readonly VITE_INVOICE_PAY_ADDRESS?: string
  readonly VITE_P2P_ADDRESS?: string
  readonly VITE_CIRCLE_KIT_KEY?: string
  readonly VITE_CLIENT_KEY?: string
  readonly VITE_CLIENT_URL?: string
  readonly VITE_ONRAMP_ENABLED?: string
  readonly VITE_ONRAMP_WIDGET_BASE_URL?: string
}

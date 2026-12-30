import cors from 'cors'
import dotenv from 'dotenv'
import express from 'express'
import multer from 'multer'
import mssql from 'mssql'
import crypto from 'node:crypto'
import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { cihazBilgisiHatasi, fetchKisanReceiptsFromDevice } from './kisan/client.js'
import { ekranEngeli, type EkranIzinleri } from './ekranIzni.js'
import { ensureSchema } from './schema.js'
import { SAYFA as MANIM_SAYFA, manimDeposu } from './manimDepo.js'
import { cariVeritabaniOku } from './netsis.js'
import { dekontlariHazirla, dekontlariOku } from './dekontlar.js'
import { gunSonuSatisi } from './gunSonu.js'
import { netsisUclari } from './netsisUclar.js'
import { nakitUclari } from './nakitUclar.js'
import { faturaKontrolUclari } from './faturaKontrolUclar.js'
import { iptalUclari } from './iptalUclar.js'
import { adGeciyor, kendisininMi, pozisyonlariOku, pozisyonlariYaz, temsilciAdlari, temsilciCarileri, temsilciEngeli, temsilciGunleri, temsilciIzi, type Temsilci } from './temsilci.js'
import { chunk, safeDate, toNumberFlexible, toNumberOrUndef } from './ortak.js'
import { cariAra } from './cariArama.js'
import { eksikCariler } from './duzeltme.js'
import { AKTARILMIS_MESAJI, LOOMIS_HESAP_MESAJI, dagilimYaz, hesabiAc, type DuzeltmeSonucu } from './kilit.js'
import { yedekKapisi, yedekUclari } from './yedekUclar.js'
import { silinecekler, veriSil, type SilmeKapsami } from './veriSil.js'
import { buildPositionSkeleton, importFile, normalizeDepotCode } from './yukleme.js'
import type { ImportPositionProgress, ImportResultFile, RawSalesFile } from './satisKayit.js'

const moduleDir = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.resolve(moduleDir, '../.env') })
dotenv.config({ path: path.resolve(moduleDir, '../../.env') })
dotenv.config()

function readEnvMs(name: string, fallback: number) {
  const raw = process.env[name]
  if (!raw) return fallback
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.floor(n)
}

const env = {
  sqlServer: process.env.SQL_SERVER ?? '',
  sqlUser: process.env.SQL_USER ?? '',
  sqlPassword: process.env.SQL_PASSWORD ?? '',
  sqlDatabase: process.env.SQL_DATABASE ?? 'DinoHesap',
  sqlPort: process.env.SQL_PORT ? Number(process.env.SQL_PORT) : undefined,
  sqlTrustServerCertificate: (process.env.SQL_TRUST_SERVER_CERT ?? 'true').toLowerCase() !== 'false',
  // SQL_ENCRYPT=false: TLS'siz bağlantı (TLS kurulu olmayan SQL Server'lar için). Varsayılan: açık.
  sqlEncrypt: (process.env.SQL_ENCRYPT ?? 'true').toLowerCase() !== 'false',
  cariSqlServer: process.env.CARI_SQL_SERVER ?? process.env.DINO_SQL_SERVER ?? '',
  cariSqlUser: process.env.CARI_SQL_USER ?? process.env.DINO_SQL_USER ?? process.env.SQL_USER ?? '',
  cariSqlPassword: process.env.CARI_SQL_PASSWORD ?? process.env.DINO_SQL_PASSWORD ?? process.env.SQL_PASSWORD ?? '',
  cariSqlDatabase: process.env.CARI_SQL_DATABASE ?? process.env.DINO_SQL_DATABASE ?? '',
  cariSqlPort: process.env.CARI_SQL_PORT ? Number(process.env.CARI_SQL_PORT) : undefined,
  cariSqlEncrypt: (process.env.CARI_SQL_ENCRYPT ?? process.env.SQL_ENCRYPT ?? 'true').toLowerCase() !== 'false',
  cariSqlTrustServerCertificate:
    (process.env.CARI_SQL_TRUST_SERVER_CERT ?? process.env.SQL_TRUST_SERVER_CERT ?? 'true').toLowerCase() !== 'false',
  ismsSqlServer: process.env.CARI2_SQL_SERVER ?? process.env.ISMS_SQL_SERVER ?? '',
  ismsSqlUser: process.env.CARI2_SQL_USER ?? process.env.ISMS_SQL_USER ?? '',
  ismsSqlPassword: process.env.CARI2_SQL_PASSWORD ?? process.env.ISMS_SQL_PASSWORD ?? '',
  ismsSqlDatabase: process.env.CARI2_SQL_DATABASE ?? process.env.ISMS_SQL_DATABASE ?? '',
  ismsSqlPort: process.env.CARI2_SQL_PORT
    ? Number(process.env.CARI2_SQL_PORT)
    : process.env.ISMS_SQL_PORT
      ? Number(process.env.ISMS_SQL_PORT)
      : undefined,
  ismsSqlEncrypt:
    (
      process.env.CARI2_SQL_ENCRYPT ??
      process.env.ISMS_SQL_ENCRYPT ??
      process.env.SQL_ENCRYPT ??
      'true'
    ).toLowerCase() !== 'false',
  ismsSqlTrustServerCertificate:
    (
      process.env.CARI2_SQL_TRUST_SERVER_CERT ??
      process.env.ISMS_SQL_TRUST_SERVER_CERT ??
      process.env.SQL_TRUST_SERVER_CERT ??
      'true'
    ).toLowerCase() !== 'false',
  ismsSqlSchema: process.env.CARI2_SQL_SCHEMA ?? process.env.ISMS_SQL_SCHEMA ?? 'dbo',
  ismsSqlTable: process.env.CARI2_SQL_TABLE ?? process.env.ISMS_SQL_TABLE ?? 'Cari$',
  port: process.env.PORT ? Number(process.env.PORT) : 3001,
  adminSecret: process.env.ADMIN_SECRET ?? '',
  authTokenSecret: process.env.AUTH_TOKEN_SECRET ?? '',
  authTokenTtlMs: readEnvMs('AUTH_TOKEN_TTL_HOURS', 12) * 60 * 60 * 1000,
  corsOrigins: (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean),
  manimDir: process.env.MANIM_DIR ?? '',
  manimBaseUrl: process.env.MANIM_BASE_URL ?? process.env.MANIM_API_BASE ?? '',
  manimLoginUrl: process.env.MANIM_LOGIN_URL ?? process.env.LOGIN_URL ?? '',
  manimToken: process.env.MANIM_TOKEN ?? '',
  manimAuthPath: process.env.MANIM_AUTH_PATH ?? '/auth/login',
  manimUser: process.env.MANIM_USER ?? process.env.MANIM_USERNAME ?? process.env.MANIM_EMAIL ?? '',
  manimPassword: process.env.MANIM_PASSWORD ?? '',
  manimTokenRefreshSkewSec: readEnvMs('MANIM_TOKEN_REFRESH_SKEW_SEC', 60),
  httpRequestTimeoutMs: readEnvMs('HTTP_REQUEST_TIMEOUT_MS', 15 * 60 * 1000),
  httpHeadersTimeoutMs: readEnvMs('HTTP_HEADERS_TIMEOUT_MS', 2 * 60 * 1000),
  httpKeepAliveTimeoutMs: readEnvMs('HTTP_KEEPALIVE_TIMEOUT_MS', 75 * 1000),
  importJobTtlMs: readEnvMs('IMPORT_JOB_TTL_MS', 6 * 60 * 60 * 1000),
  importUploadDir: process.env.IMPORT_UPLOAD_DIR?.trim() || path.resolve(moduleDir, '../uploads/import-jobs'),
}

const manimEnvFileCandidates = Array.from(
  new Set([
    path.resolve(moduleDir, '../.env'),
    path.resolve(moduleDir, '../.env.local'),
    path.resolve(moduleDir, '../.env.production'),
    path.resolve(moduleDir, '../.env.development'),
    path.resolve(moduleDir, '../../.env'),
    path.resolve(moduleDir, '../../.env.local'),
    path.resolve(moduleDir, '../../.env.production'),
    path.resolve(moduleDir, '../../.env.development'),
    path.resolve(moduleDir, 'server/.env'),
    path.resolve(moduleDir, 'server/.env.local'),
    path.resolve(moduleDir, 'server/.env.production'),
    path.resolve(moduleDir, 'server/.env.development'),
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '.env.local'),
    path.resolve(process.cwd(), '.env.production'),
    path.resolve(process.cwd(), '.env.development'),
    path.resolve(process.cwd(), 'server/.env'),
    path.resolve(process.cwd(), 'server/.env.local'),
    path.resolve(process.cwd(), 'server/.env.production'),
    path.resolve(process.cwd(), 'server/.env.development'),
  ]),
)
let manimEnvLastSyncDebug = 'sync-calismadi'

function firstNonEmpty(values: Array<unknown>) {
  for (const value of values) {
    const text = String(value ?? '').trim()
    if (text) return text
  }
  return ''
}

async function syncManimConfigFromEnvironment() {
  const parsedFromFiles: Record<string, string> = {}
  const debugRows: string[] = []
  for (const candidate of manimEnvFileCandidates) {
    try {
      const raw = await fs.readFile(candidate, 'utf-8')
      const parsed = dotenv.parse(raw)
      const hasUser = !!firstNonEmpty([parsed.MANIM_USER, parsed.MANIM_USERNAME, parsed.MANIM_EMAIL])
      const hasPassword = !!firstNonEmpty([parsed.MANIM_PASSWORD])
      debugRows.push(`${candidate} user=${hasUser ? '1' : '0'} pass=${hasPassword ? '1' : '0'}`)
      for (const [k, v] of Object.entries(parsed)) {
        if (!parsedFromFiles[k] && String(v ?? '').trim()) {
          parsedFromFiles[k] = String(v ?? '')
        }
      }
    } catch {
      debugRows.push(`${candidate} read=0`)
    }
  }

  const nextBaseUrl = firstNonEmpty([
    process.env.MANIM_BASE_URL,
    process.env.MANIM_API_BASE,
    parsedFromFiles.MANIM_BASE_URL,
    parsedFromFiles.MANIM_API_BASE,
    env.manimBaseUrl,
  ])
  const nextLoginUrl = firstNonEmpty([
    process.env.MANIM_LOGIN_URL,
    process.env.LOGIN_URL,
    parsedFromFiles.MANIM_LOGIN_URL,
    parsedFromFiles.LOGIN_URL,
    env.manimLoginUrl,
  ])
  const nextAuthPath = firstNonEmpty([
    process.env.MANIM_AUTH_PATH,
    parsedFromFiles.MANIM_AUTH_PATH,
    env.manimAuthPath,
    '/auth/login',
  ])
  const nextUser = firstNonEmpty([
    process.env.MANIM_USER,
    process.env.MANIM_USERNAME,
    process.env.MANIM_EMAIL,
    parsedFromFiles.MANIM_USER,
    parsedFromFiles.MANIM_USERNAME,
    parsedFromFiles.MANIM_EMAIL,
    env.manimUser,
  ])
  const nextPassword = firstNonEmpty([process.env.MANIM_PASSWORD, parsedFromFiles.MANIM_PASSWORD, env.manimPassword])
  const nextToken = firstNonEmpty([process.env.MANIM_TOKEN, parsedFromFiles.MANIM_TOKEN, env.manimToken])
  const skewRaw = firstNonEmpty([
    process.env.MANIM_TOKEN_REFRESH_SKEW_SEC,
    parsedFromFiles.MANIM_TOKEN_REFRESH_SKEW_SEC,
  ])
  const skew = Number(skewRaw)

  env.manimBaseUrl = nextBaseUrl
  env.manimLoginUrl = nextLoginUrl
  env.manimAuthPath = nextAuthPath
  env.manimUser = nextUser
  env.manimPassword = nextPassword
  env.manimToken = nextToken
  if (Number.isFinite(skew) && skew > 0) env.manimTokenRefreshSkewSec = Math.floor(skew)
  manimEnvLastSyncDebug = debugRows.join(' | ')
}

type QueuedImportFile = {
  fileName: string
  serverFilePath: string
  selectedDepot: string | null
  status: 'pending' | 'running' | 'completed' | 'failed'
  errorMessage?: string
  positions: ImportPositionProgress[]
}
type ImportJobStatus = 'queued' | 'running' | 'completed' | 'failed'
type ImportJob = {
  id: string
  ownerUserName: string
  status: ImportJobStatus
  files: QueuedImportFile[]
  results: ImportResultFile[]
  totalFiles: number
  processedFiles: number
  currentFileName?: string
  errorMessage?: string
  createdAt: string
  startedAt?: string
  finishedAt?: string
}

function sanitizeUploadFileName(fileName: string) {
  const safe = fileName.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').trim()
  return safe || 'upload.json'
}

async function safeDeleteFile(filePath: string) {
  try {
    await fs.unlink(filePath)
  } catch (e) {
    const code = typeof e === 'object' && e ? String((e as { code?: unknown }).code ?? '') : ''
    if (code !== 'ENOENT') throw e
  }
}

function normalizeIpText(value: unknown) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  return raw.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
}

function normalizeDeviceCredentials(input: { ip?: unknown; user?: unknown; password?: unknown }) {
  const ip = normalizeIpText(input.ip)
  const user = String(input.user ?? '').trim()
  const password = String(input.password ?? '').trim()
  return { ip, user, password }
}

function buildCounterId(args: { rawId?: unknown; transactionDateTime?: unknown }) {
  const rawId = String(args.rawId ?? '').trim()
  const time = String(args.transactionDateTime ?? '').trim()
  if (time) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:[.:](\d{1,6}))?/.exec(time)
    if (m) {
      const ms = String(m[7] ?? '000')
        .slice(0, 3)
        .padEnd(3, '0')
      return `${m[1]}${m[2]}${m[3]}${m[4]}${m[5]}${m[6]}${ms}`
    }
  }
  const digits = rawId.replace(/\D+/g, '')
  return digits || rawId
}

function buildReceiptIdVariants(args: { rawId?: unknown; transactionDateTime?: unknown }) {
  const out = new Set<string>()
  const rawId = String(args.rawId ?? '').trim()
  const canonical = buildCounterId(args).trim()
  if (canonical) out.add(canonical)
  if (rawId) out.add(rawId)
  const rawDigits = rawId.replace(/\D+/g, '').trim()
  if (rawDigits) out.add(rawDigits)
  return out
}

function mapReceiptBanknotes(details: Array<{ nominal?: number; qty?: number }> | undefined) {
  const out: Record<string, number> = { '200': 0, '100': 0, '50': 0, '20': 0, '10': 0, '5': 0, '1': 0 }
  for (const d of details ?? []) {
    const nominal = Number(d?.nominal ?? 0)
    const qty = Number(d?.qty ?? 0)
    if (!Number.isFinite(nominal) || !Number.isFinite(qty)) continue
    const key = String(Math.round(nominal))
    if (!(key in out)) continue
    out[key] += qty
  }
  return out
}

function normalizeManimMatch(value: string) {
  return value
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replaceAll('ı', 'i')
    .replaceAll('İ', 'i')
    .replaceAll('ş', 's')
    .replaceAll('ğ', 'g')
    .replaceAll('ü', 'u')
    .replaceAll('ö', 'o')
    .replaceAll('ç', 'c')
    .replace(/[^a-z0-9]+/g, '')
}

function manimBankMatchers(bankName: string) {
  const n = normalizeManimMatch(bankName)
  if (!n) return []
  if (n.includes('ziraat')) return ['ziraat']
  if (n.includes('isbankasi') || n.includes('isbank')) return ['isbankasi', 'isbank']
  if (n.includes('garanti')) return ['garanti']
  if (n.includes('yapikredi') || n.includes('ykb')) return ['yapikredi', 'ykb']
  if (n.includes('akbank')) return ['akbank']
  if (n.includes('vakifbank') || n.includes('vakif')) return ['vakifbank', 'vakif']
  if (n.includes('halkbank') || n.includes('halk')) return ['halkbank', 'halk']
  if (n.includes('qnb') || n.includes('finans')) return ['qnb', 'finans']
  if (n.includes('denizbank') || n.includes('deniz')) return ['denizbank', 'deniz']
  return [n]
}

function getManimDir() {
  const fromEnv = env.manimDir.trim()
  if (fromEnv) return fromEnv
  return path.resolve(process.cwd(), '..', '..', 'Manim')
}

type ManimAccount = { id: string; label: string }

async function loadManimAccounts(): Promise<ManimAccount[]> {
  const manimDir = getManimDir()
  const statePath = path.join(manimDir, 'sync_state.json')
  try {
    const raw = await fs.readFile(statePath, 'utf-8')
    const parsed = JSON.parse(raw) as { accounts?: Record<string, { label?: unknown }> }
    const accounts = parsed?.accounts ?? {}
    return Object.entries(accounts)
      .map(([id, v]) => ({ id: String(id), label: String(v?.label ?? '').trim() }))
      .filter((x) => x.id && x.label)
  } catch {
    return []
  }
}

type ManimReceiptCandidate = {
  receiptNo: string
  receiptDate: string
  amount: number
  direction?: string
  explanation?: string
  correspondentCode?: string
  correspondentLabel?: string
  bankAccountId?: string
  bankAccountLabel?: string
  receiptStatusCode?: string
}

function manimIsoDay(d: Date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}

function manimIstanbulUtcRange(isoDay: string) {
  const [yRaw, mRaw, dRaw] = isoDay.split('-')
  const y = Number(yRaw)
  const m = Number(mRaw)
  const d = Number(dRaw)
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return { startIso: `${isoDay}T00:00:00.000Z`, endIso: `${isoDay}T23:59:59.999Z` }
  }
  // Turkey is UTC+3 year-round. Convert local-day boundaries to UTC.
  const start = new Date(Date.UTC(y, m - 1, d, -3, 0, 0, 0))
  const end = new Date(Date.UTC(y, m - 1, d, 20, 59, 59, 999))
  return { startIso: start.toISOString(), endIso: end.toISOString() }
}

function manimAbsDiff(a: number, b: number) {
  return Math.abs((Number(a) || 0) - (Number(b) || 0))
}

async function loadManimReceipts(accountId: string): Promise<ManimReceiptCandidate[]> {
  const manimDir = getManimDir()
  const filePath = path.join(manimDir, 'hesap_hareketleri', `${accountId}.json`)
  try {
    const raw = await fs.readFile(filePath, 'utf-8')
    const rows = JSON.parse(raw) as unknown
    if (!Array.isArray(rows)) return []
    return rows
      .map((r) => {
        const obj = r as any
        const receiptNo = String(obj?.receiptNo ?? '').trim()
        const receiptDate = String(obj?.receiptDate ?? '').trim()
        const amount =
          typeof obj?.receiptAmount === 'number' ? obj.receiptAmount : (toNumberFlexible(obj?.receiptAmount) ?? 0)
        const direction = typeof obj?.direction === 'string' ? obj.direction : undefined
        const explanation = typeof obj?.explanation === 'string' ? obj.explanation : undefined
        const receiptStatusCode = String(obj?.receiptStatus?.code ?? '').trim() || undefined
        const correspondentCode =
          String(obj?.correspondentCode ?? obj?.correspondent?.code ?? obj?.correspondent?.erpCode ?? '').trim() ||
          undefined
        const correspondentLabel = String(obj?.correspondent?.label ?? '').trim() || undefined
        const bankAccountId = typeof obj?.bankAccount?._id === 'string' ? obj.bankAccount._id : accountId
        const bankAccountLabel = typeof obj?.bankAccount?.label === 'string' ? obj.bankAccount.label : undefined
        if (!receiptNo || !receiptDate || !Number.isFinite(amount)) return null
        const candidate: ManimReceiptCandidate = {
          receiptNo,
          receiptDate,
          amount,
          ...(direction ? { direction } : {}),
          ...(explanation ? { explanation } : {}),
          ...(receiptStatusCode ? { receiptStatusCode } : {}),
          ...(correspondentCode ? { correspondentCode } : {}),
          ...(correspondentLabel ? { correspondentLabel } : {}),
          ...(bankAccountId ? { bankAccountId } : {}),
          ...(bankAccountLabel ? { bankAccountLabel } : {}),
        }
        return candidate
      })
      .filter((x): x is ManimReceiptCandidate => !!x)
  } catch {
    return []
  }
}

function hasManimRemoteConfig() {
  const hasBase = !!env.manimBaseUrl.trim()
  const hasStaticToken = !!env.manimToken.trim()
  const hasRefreshCreds = !!env.manimUser.trim() && !!env.manimPassword.trim()
  return hasBase && (hasStaticToken || hasRefreshCreds)
}

type ManimTokenState = {
  token: string
  expiresAtMs?: number
  refreshing?: Promise<string>
}

const manimTokenState: ManimTokenState = {
  token: env.manimToken.trim(),
  expiresAtMs: undefined,
}

function parseJwtExpMs(token: string): number | undefined {
  const parts = token.split('.')
  if (parts.length < 2) return undefined
  try {
    const payloadRaw = Buffer.from(parts[1], 'base64url').toString('utf-8')
    const payload = JSON.parse(payloadRaw) as { exp?: unknown }
    const expSec = typeof payload.exp === 'number' ? payload.exp : undefined
    if (!expSec || !Number.isFinite(expSec)) return undefined
    return expSec * 1000
  } catch {
    return undefined
  }
}

manimTokenState.expiresAtMs = parseJwtExpMs(manimTokenState.token)

function isManimTokenExpiredOrNear(expMs?: number) {
  if (!expMs) return false
  const skewMs = Math.max(5, env.manimTokenRefreshSkewSec) * 1000
  return Date.now() >= expMs - skewMs
}

function extractManimTokenFromAuthResponse(obj: unknown) {
  const x = obj as any
  const direct =
    (typeof x?.token === 'string' && x.token) ||
    (typeof x?.accessToken === 'string' && x.accessToken) ||
    (typeof x?.jwt === 'string' && x.jwt) ||
    (typeof x?.id_token === 'string' && x.id_token) ||
    (typeof x?.data?.token === 'string' && x.data.token) ||
    (typeof x?.data?.accessToken === 'string' && x.data.accessToken) ||
    ''
  return String(direct || '').trim()
}

async function refreshManimToken(): Promise<string> {
  await syncManimConfigFromEnvironment()
  if (!env.manimBaseUrl.trim()) throw new Error('MANIM_BASE_URL tanimli degil')

  const configuredToken = env.manimToken.trim()
  if (configuredToken) {
    const expMs = parseJwtExpMs(configuredToken)
    if (!isManimTokenExpiredOrNear(expMs)) {
      manimTokenState.token = configuredToken
      manimTokenState.expiresAtMs = expMs
      return configuredToken
    }
  }

  if (!env.manimUser.trim() || !env.manimPassword.trim()) {
    const missing: string[] = []
    if (!env.manimUser.trim()) missing.push('MANIM_USER')
    if (!env.manimPassword.trim()) missing.push('MANIM_PASSWORD')
    throw new Error(
      `Manim token suresi doldu. Otomatik yenileme icin MANIM_USER ve MANIM_PASSWORD gerekli. Eksik: ${missing.join(', ')}. EnvDebug: ${manimEnvLastSyncDebug}`,
    )
  }

  const authPaths = uniqueStrings([
    env.manimAuthPath.trim(),
    '/auth/login',
    '/auth/signin',
    '/user/login',
    '/users/login',
    '/login',
  ])
  const authUrls = uniqueStrings([
    env.manimLoginUrl.trim(),
    ...manimBaseUrlCandidates().flatMap((base) => authPaths.map((p) => combineManimUrl(base, p))),
  ])

  const payloads = [
    { email: env.manimUser, password: env.manimPassword, rememberMe: true },
    { email: env.manimUser, password: env.manimPassword },
    { userName: env.manimUser, password: env.manimPassword },
    { username: env.manimUser, password: env.manimPassword },
  ]

  let lastError = ''
  const tried: string[] = []
  for (const url of authUrls) {
    for (const body of payloads) {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const text = await res.text().catch(() => '')
      tried.push(`${res.status} ${url}`)
      if (!res.ok) {
        lastError = text || `Manim auth HTTP ${res.status}`
        if (res.status === 404 || res.status === 405) break
        continue
      }
      const parsed = (() => {
        try {
          return text ? JSON.parse(text) : null
        } catch {
          return null
        }
      })()
      const token = extractManimTokenFromAuthResponse(parsed)
      if (!token) {
        lastError = 'Manim auth basarili fakat token donmedi'
        continue
      }
      manimTokenState.token = token
      manimTokenState.expiresAtMs = parseJwtExpMs(token)
      return token
    }
  }

  const triedText = tried.length ? ` Denenen auth URL'leri: ${tried.join(' | ')}` : ''
  throw new Error((lastError || 'Manim token yenilenemedi') + triedText)
}

async function getManimToken(forceRefresh = false): Promise<string> {
  const hasToken = !!manimTokenState.token
  const shouldRefresh = forceRefresh || !hasToken || isManimTokenExpiredOrNear(manimTokenState.expiresAtMs)
  if (!shouldRefresh) return manimTokenState.token
  if (manimTokenState.refreshing) return manimTokenState.refreshing

  manimTokenState.refreshing = refreshManimToken().finally(() => {
    manimTokenState.refreshing = undefined
  })
  return manimTokenState.refreshing
}

async function manimRemoteHeaders() {
  const token = await getManimToken(false)
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  } as const
}

function manimEncodeQuery(obj: unknown) {
  return encodeURIComponent(JSON.stringify(obj))
}

function uniqueStrings(values: string[]) {
  const seen = new Set<string>()
  const out: string[] = []
  for (const v of values) {
    const x = String(v ?? '').trim()
    if (!x || seen.has(x)) continue
    seen.add(x)
    out.push(x)
  }
  return out
}

function manimBaseUrlCandidates() {
  const raw = env.manimBaseUrl.trim().replace(/\/+$/, '')
  if (!raw) return []
  const hasApi = /\/api$/i.test(raw)
  const withApi = hasApi ? raw : `${raw}/api`
  const withoutApi = hasApi ? raw.replace(/\/api$/i, '') : raw
  return uniqueStrings([raw, withApi, withoutApi])
}

function combineManimUrl(base: string, endpointPath: string) {
  const normalizedPath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`
  return `${base.replace(/\/+$/, '')}${normalizedPath}`
}

function isManimTokenExpiredResponse(status: number, bodyText: string) {
  if (status === 401) return true
  const t = (bodyText ?? '').toLowerCase()
  return t.includes('jwtexpirederror') || t.includes('jwt expired') || t.includes('token expired')
}

/** Banka yoğunken (429, 5xx) ya da bağlantı koptuğunda kısa aralıkla iki kez daha dener. */
async function manimIstek(url: string, headers: Record<string, string>) {
  for (let deneme = 0; ; deneme++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) })
      if (deneme >= 2 || (res.status !== 429 && res.status < 500)) return res
      await res.body?.cancel()
    } catch (e) {
      if (e instanceof Error && e.name === 'TimeoutError') throw new Error('Manim 20 saniyede cevap vermedi')
      if (deneme >= 2) throw new Error('Manim ile bağlantı kurulamadı')
    }
    await new Promise((r) => setTimeout(r, 400 * (deneme + 1)))
  }
}

async function manimFetchJson<T>(url: string): Promise<T> {
  const run = async () => {
    const headers = await manimRemoteHeaders()
    const res = await manimIstek(url, headers)
    const text = await res.text().catch(() => '')
    const parsed = (() => {
      try {
        return text ? (JSON.parse(text) as T) : (null as T)
      } catch {
        return null
      }
    })()
    return { res, text, parsed }
  }

  let first = await run()
  if (!first.res.ok && isManimTokenExpiredResponse(first.res.status, first.text)) {
    await getManimToken(true)
    first = await run()
  }
  if (!first.res.ok) {
    throw new Error(first.text || `Manim HTTP ${first.res.status}`)
  }
  return first.parsed as T
}

/** Son çalışan adres; her istekte yanlış adres yeniden denenmesin. */
let manimCalisanAdres = ''

async function manimFetchJsonWithFallback<T>(endpoint: string): Promise<T> {
  const adresler = manimBaseUrlCandidates()
  const sirali = adresler.includes(manimCalisanAdres) ? uniqueStrings([manimCalisanAdres, ...adresler]) : adresler
  let last404Error = ''
  for (const adres of sirali) {
    try {
      const r = await manimFetchJson<T>(combineManimUrl(adres, endpoint))
      manimCalisanAdres = adres
      return r
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e ?? '')
      const lower = msg.toLowerCase()
      if (lower.includes('not found') || msg.includes('404')) {
        last404Error = msg
        continue
      }
      throw e
    }
  }
  throw new Error(last404Error || 'Manim endpoint bulunamadi')
}

type ManimRemoteAccount = { _id?: string; label?: string }

async function manimHesaplariGetir(): Promise<ManimAccount[]> {
  const endpoint = `/bankAccount/where/${manimEncodeQuery({})}`
  const list = await manimFetchJsonWithFallback<ManimRemoteAccount[]>(endpoint)
  return (Array.isArray(list) ? list : [])
    .map((a) => ({ id: String(a?._id ?? '').trim(), label: String(a?.label ?? '').trim() }))
    .filter((x) => x.id && x.label)
}

type ManimReceiptRaw = {
  _id?: string
  receiptNo?: unknown
  receiptDate?: unknown
  receiptAmount?: unknown
  direction?: unknown
  explanation?: unknown
  receiptStatus?: unknown
  receiptStatusCode?: unknown
  correspondent?: unknown
  correspondentCode?: unknown
  bankAccount?: unknown
}

async function manimSayfaGetir(accountId: string, aralik: { startIso: string; endIso: string }, atla: number) {
  const queryObj = {
    query: {
      bankAccount: accountId,
      receiptDate: { $gte: aralik.startIso, $lte: aralik.endIso },
    },
    options: { limit: MANIM_SAYFA, skip: atla, sort: { receiptDate: -1 } },
  }
  const rows = await manimFetchJsonWithFallback<ManimReceiptRaw[]>(`/receipt/where/${manimEncodeQuery(queryObj)}`)

  const receipts = (Array.isArray(rows) ? rows : [])
    .map((obj) => {
      const receiptNo = String(obj?.receiptNo ?? '').trim()
      const receiptDate = String(obj?.receiptDate ?? '').trim()
      const amount =
        typeof obj?.receiptAmount === 'number'
          ? (obj.receiptAmount as number)
          : (toNumberFlexible(obj?.receiptAmount) ?? 0)
      const direction = typeof obj?.direction === 'string' ? obj.direction : undefined
      const explanation = typeof obj?.explanation === 'string' ? obj.explanation : undefined
      const receiptStatusCode =
        String(
          (obj as any)?.receiptStatusCode ??
            (typeof (obj as any)?.receiptStatus === 'object' && (obj as any)?.receiptStatus
              ? (obj as any)?.receiptStatus?.code
              : '') ??
            '',
        ).trim() || undefined
      const correspondentObj =
        typeof obj?.correspondent === 'object' && obj?.correspondent
          ? (obj.correspondent as Record<string, unknown>)
          : null
      const correspondentCode =
        String(
          obj?.correspondentCode ?? (correspondentObj?.code as unknown) ?? (correspondentObj?.erpCode as unknown) ?? '',
        ).trim() || undefined
      const correspondentLabel = String(correspondentObj?.label ?? '').trim() || undefined
      if (!receiptNo || !receiptDate || !Number.isFinite(amount)) return null
      const candidate: ManimReceiptCandidate = {
        receiptNo,
        receiptDate,
        amount,
        ...(direction ? { direction } : {}),
        ...(explanation ? { explanation } : {}),
        ...(receiptStatusCode ? { receiptStatusCode } : {}),
        ...(correspondentCode ? { correspondentCode } : {}),
        ...(correspondentLabel ? { correspondentLabel } : {}),
        bankAccountId: accountId,
      }
      return candidate
    })
    .filter((x): x is ManimReceiptCandidate => !!x)

  return { satirlar: receipts, alinan: Array.isArray(rows) ? rows.length : 0 }
}

const manimDepo = manimDeposu({ hesaplariGetir: manimHesaplariGetir, sayfaGetir: manimSayfaGetir })

/** Hesapların aralıktaki hareketleri: Manim'den ya da (bağlantı tanımlı değilse) yerel dosyalardan. */
async function manimHareketleri(hesaplar: ManimAccount[], startIso: string, endIso: string) {
  if (hasManimRemoteConfig()) return manimDepo.hareketler(hesaplar, startIso, endIso)
  const l = await Promise.all(hesaplar.map(async (h) => (await loadManimReceipts(h.id)).map((r) => ({ ...r, bankAccountId: r.bankAccountId ?? h.id, bankAccountLabel: r.bankAccountLabel ?? h.label }))))
  return l.flat()
}

/** "sunucu,1433" yazımını sürücünün beklediği iki alana ayırır (Netsis servisi aynı yazımı doğrudan kabul eder). */
const sqlAdresi = (ad: string, port?: number) => {
  const m = /^([^,]+),\s*(\d+)$/.exec(ad.trim())
  return m ? { server: m[1].trim(), port: Number(m[2]) } : { server: ad.trim(), port }
}

/** Sürücünün şifreleme ayarı. Node, TLS sunucu adı olarak IP kabul etmez; sertifika denetlenmiyorsa yerine sabit bir ad verilir. */
const sqlSifreleme = (ad: string, encrypt: boolean, trustServerCertificate: boolean) => ({
  encrypt,
  trustServerCertificate,
  ...(trustServerCertificate && net.isIP(sqlAdresi(ad).server.split('\\')[0]) ? { serverName: 'sqlserver' } : {}),
})

let poolPromise: Promise<mssql.ConnectionPool> | null = null
/** Yedeğe geri dönülürken veritabanına yeni bağlantı açılmaz. */
let havuzKapali = false
let cariPoolPromise: Promise<mssql.ConnectionPool> | null = null
let cariPoolAdi = ''
let ismsPoolPromise: Promise<mssql.ConnectionPool> | null = null

function getPool() {
  if (havuzKapali) throw new Error('Veritabanı yedeğe geri döndürülüyor')
  if (!poolPromise) {
    if (/^hesapkapatma$/i.test(env.sqlDatabase.trim())) {
      throw new Error(
        'SQL_DATABASE eski HesapKapatma veritabanını gösteriyor. Bu uygulama kendi veritabanıyla (DinoHesap) çalışır.',
      )
    }
    if (!env.sqlServer || !env.sqlUser || !env.sqlPassword || !env.sqlDatabase) {
      throw new Error('SQL bağlantı env değişkenleri eksik: SQL_SERVER, SQL_USER, SQL_PASSWORD, SQL_DATABASE')
    }
    const yeni = new mssql.ConnectionPool({
      ...sqlAdresi(env.sqlServer, env.sqlPort),
      user: env.sqlUser,
      password: env.sqlPassword,
      database: env.sqlDatabase,
      options: sqlSifreleme(env.sqlServer, env.sqlEncrypt, env.sqlTrustServerCertificate),
    }).connect()
    poolPromise = yeni
    // Bağlantı kurulamazsa sonraki istek yeniden denesin.
    yeni.catch(() => {
      if (poolPromise === yeni) poolPromise = null
    })
  }
  return poolPromise
}

const cariAyari = (database: string) => ({
  ...sqlAdresi(env.cariSqlServer, env.cariSqlPort),
  user: env.cariSqlUser,
  password: env.cariSqlPassword,
  database,
  options: sqlSifreleme(env.cariSqlServer, env.cariSqlEncrypt, env.cariSqlTrustServerCertificate),
})

/** Bakiye ve cari sorgularının veritabanı: yönetim ekranında yazılan, boşsa kurulumdaki. */
async function cariVeritabani() {
  return (await cariVeritabaniOku(await getPool())) || env.cariSqlDatabase
}

async function getCariPool() {
  const ad = await cariVeritabani()
  if (cariPoolPromise && cariPoolAdi !== ad) {
    const eski = cariPoolPromise
    cariPoolPromise = null
    // Eski veritabanında süren sorgular bitsin diye bağlantı biraz sonra kapatılır.
    setTimeout(() => void eski.then((p) => p.close()).catch(() => undefined), 60_000).unref()
  }
  if (!cariPoolPromise) {
    if (!env.cariSqlServer || !env.cariSqlUser || !env.cariSqlPassword || !ad) {
      throw new Error('Netsis bağlantısı tanımlı değil. Ayar dosyasına SQL sunucusu, kullanıcı ve şifreyi yazın (CARI_SQL_…).')
    }
    const yeni = new mssql.ConnectionPool(cariAyari(ad)).connect()
    cariPoolPromise = yeni
    cariPoolAdi = ad
    // Bağlantı kurulamazsa sonraki istek yeniden denesin.
    yeni.catch(() => {
      if (cariPoolPromise === yeni) cariPoolPromise = null
    })
  }
  return cariPoolPromise
}

async function cariDene(ad: string) {
  let pool: mssql.ConnectionPool | null = null
  try {
    pool = await new mssql.ConnectionPool(cariAyari(ad)).connect()
    await pool.request().query('SELECT TOP 1 1 AS n FROM dbo.TBLCASABIT WITH (NOLOCK); SELECT TOP 1 1 AS n FROM dbo.TBLCAHAR WITH (NOLOCK)')
  } catch {
    throw new Error(`${ad} veritabanı açılamadı ya da içinde Netsis cari tabloları yok.`)
  } finally {
    await pool?.close().catch(() => undefined)
  }
}

function getIsmsPool() {
  if (!ismsPoolPromise) {
    if (!env.ismsSqlServer || !env.ismsSqlUser || !env.ismsSqlPassword || !env.ismsSqlDatabase) {
      throw new Error(
        'ISMS SQL bağlantı env değişkenleri eksik: CARI2_SQL_SERVER, CARI2_SQL_USER, CARI2_SQL_PASSWORD, CARI2_SQL_DATABASE',
      )
    }
    ismsPoolPromise = new mssql.ConnectionPool({
      ...sqlAdresi(env.ismsSqlServer, env.ismsSqlPort),
      user: env.ismsSqlUser,
      password: env.ismsSqlPassword,
      database: env.ismsSqlDatabase,
      options: sqlSifreleme(env.ismsSqlServer, env.ismsSqlEncrypt, env.ismsSqlTrustServerCertificate),
    }).connect()
    // Bağlantı kurulamazsa sonraki istek yeniden denesin.
    ismsPoolPromise.catch(() => (ismsPoolPromise = null))
  }
  return ismsPoolPromise
}

function parseYmdDateText(value: unknown) {
  const s = String(value ?? '').trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return { ok: false as const, error: 'Tarih formatı YYYY-MM-DD olmalı' }
  const yyyy = Number(m[1])
  const mm = Number(m[2])
  const dd = Number(m[3])
  if (!Number.isFinite(yyyy) || !Number.isFinite(mm) || !Number.isFinite(dd))
    return { ok: false as const, error: 'Tarih formatı geçersiz' }
  const d = new Date(Date.UTC(yyyy, mm - 1, dd))
  if (Number.isNaN(d.getTime())) return { ok: false as const, error: 'Tarih formatı geçersiz' }
  return { ok: true as const, date: s }
}

function ymdAddDays(ymd: string, deltaDays: number) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd ?? '').trim())
  if (!m) return ''
  const yyyy = Number(m[1])
  const mm = Number(m[2])
  const dd = Number(m[3])
  if (!Number.isFinite(yyyy) || !Number.isFinite(mm) || !Number.isFinite(dd)) return ''
  const d = new Date(Date.UTC(yyyy, mm - 1, dd))
  if (Number.isNaN(d.getTime())) return ''
  d.setUTCDate(d.getUTCDate() + deltaDays)
  return d.toISOString().slice(0, 10)
}

function pickColumnName(colsUpper: Set<string>, candidates: string[]) {
  for (const c of candidates) {
    const u = c.toUpperCase()
    if (colsUpper.has(u)) return c
  }
  for (const col of colsUpper.values()) {
    const normalized = col.replace(/\s+/g, '').toUpperCase()
    for (const c of candidates) {
      if (normalized === c.replace(/\s+/g, '').toUpperCase()) return col
    }
  }
  return null
}

async function fetchCariBorcBakiyeleri(args: { asOfDateYmd: string; cariCodes: string[] }) {
  const pool = await getCariPool()
  const colsRes = await pool
    .request()
    .input('TableName', mssql.NVarChar(128), 'TBLCAHAR')
    .query(`SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = @TableName`)
  const colsUpper = new Set<string>(
    (colsRes.recordset ?? [])
      .map((r) =>
        String((r as any).COLUMN_NAME ?? '')
          .trim()
          .toUpperCase(),
      )
      .filter(Boolean),
  )

  const codeCol = pickColumnName(colsUpper, [
    'CARKOD',
    'CARIKOD',
    'CARI_KOD',
    'CARI_KODU',
    'CHKODU',
    'CH_KODU',
    'CARI_CODE',
    'CUST_CODE',
  ])
  const dateCol = pickColumnName(colsUpper, [
    'TARIH',
    'TAR',
    'ISLEM_TARIHI',
    'ISLEMTARIHI',
    'TARIHSAAT',
    'TARIH_SAAT',
    'DATE_',
    'TRH',
  ])
  if (!codeCol || !dateCol) {
    throw new Error('TBLCAHAR kolonları tespit edilemedi (cari kodu / tarih)')
  }

  const balanceColCandidate = pickColumnName(colsUpper, [
    'BAKIYE',
    'CARIBAKIYE',
    'CARI_BAKIYE',
    'BAK',
    'NETBAKIYE',
    'NET_BAKIYE',
  ])
  const borcCol = pickColumnName(colsUpper, ['BORC', 'BORC_TUTAR', 'BORC_TUTARI', 'DEBIT', 'DB'])
  const alacakCol = pickColumnName(colsUpper, ['ALACAK', 'ALACAK_TUTAR', 'ALACAK_TUTARI', 'CREDIT', 'CR'])

  const values = args.cariCodes
    .map((x) => String(x ?? '').trim())
    .filter((x) => !!x)
    .slice(0, 800)

  if (values.length === 0) return new Map<string, number>()

  let balanceCol: string | null = balanceColCandidate
  if (balanceCol) {
    const probe = await pool
      .request()
      .query(`SELECT TOP 1 1 AS ok FROM dbo.TBLCAHAR WITH (NOLOCK) WHERE [${balanceCol}] IS NOT NULL`)
    const hasAny = (probe.recordset ?? []).length > 0
    if (!hasAny) balanceCol = null
  }

  const req = pool.request()
  req.input('AsOf', mssql.Date, args.asOfDateYmd)
  const inParams: string[] = []
  values.forEach((v, idx) => {
    const name = `c${idx}`
    inParams.push(`@${name}`)
    req.input(name, mssql.NVarChar(64), v)
  })

  let query: string
  if (balanceCol) {
    query = `
;WITH base AS (
  SELECT
    CAST(${codeCol} AS NVARCHAR(64)) AS CariCode,
    CAST(${balanceCol} AS DECIMAL(18, 2)) AS Balance,
    ROW_NUMBER() OVER (PARTITION BY ${codeCol} ORDER BY ${dateCol} DESC) AS rn
  FROM dbo.TBLCAHAR WITH (NOLOCK)
  WHERE ${dateCol} <= @AsOf
    AND ${codeCol} IN (${inParams.join(', ')})
)
SELECT CariCode AS code, Balance AS balance
FROM base
WHERE rn = 1
`
  } else if (borcCol && alacakCol) {
    query = `
SELECT
  CAST(${codeCol} AS NVARCHAR(64)) AS code,
  CAST(SUM(COALESCE(${borcCol}, 0) - COALESCE(${alacakCol}, 0)) AS DECIMAL(18, 2)) AS balance
FROM dbo.TBLCAHAR WITH (NOLOCK)
WHERE ${dateCol} <= @AsOf
  AND ${codeCol} IN (${inParams.join(', ')})
GROUP BY ${codeCol}
`
  } else {
    throw new Error('TBLCAHAR kolonları tespit edilemedi (bakiye veya borç/alacak)')
  }

  const r = await req.query(query)
  const map = new Map<string, number>()
  for (const row of (r.recordset ?? []) as Array<{ code?: unknown; balance?: unknown }>) {
    const code = String(row.code ?? '').trim()
    if (!code) continue
    const bal = Number(row.balance ?? 0) || 0
    map.set(code, bal)
  }
  return map
}

/** Sunucuyu bekletmeden hesaplar; arka arkaya giriş denemeleri diğer kullanıcıları yavaşlatmasın. */
const hashPassword = (password: string, salt: Buffer) => promisify(crypto.pbkdf2)(password, salt, 120_000, 32, 'sha256')

const EN_KISA_SIFRE = 8
const SIFRE_KISA = `Şifre en az ${EN_KISA_SIFRE} karakter olmalı`

type RoleCode = 'ADMIN' | 'PLAN_MUHASEBE' | 'SHEF' | 'TEMSILCI'
type ScreenPermissions = {
  canMain: boolean
  canMutabakat: boolean
  canBayiHavaleMatch: boolean
  canPositionRepresentative: boolean
  canNetsisAktarim: boolean
  canUserAdmin: boolean
}

function normalizeRoleCode(value: string): RoleCode {
  const v = value.trim().toUpperCase()
  if (v === 'ADMIN') return 'ADMIN'
  if (v === 'PLAN_MUHASEBE') return 'PLAN_MUHASEBE'
  if (v === 'TEMSILCI') return 'TEMSILCI'
  return 'SHEF'
}

function defaultPermissionsForRole(roleCode: RoleCode): ScreenPermissions {
  if (roleCode === 'ADMIN') {
    return {
      canMain: true,
      canMutabakat: true,
      canBayiHavaleMatch: true,
      canPositionRepresentative: true,
      canNetsisAktarim: true,
      canUserAdmin: true,
    }
  }
  if (roleCode === 'TEMSILCI') {
    return { canMain: true, canMutabakat: true, canBayiHavaleMatch: false, canPositionRepresentative: false, canNetsisAktarim: false, canUserAdmin: false }
  }
  return {
    canMain: true,
    canMutabakat: true,
    canBayiHavaleMatch: true,
    canPositionRepresentative: true,
    canNetsisAktarim: roleCode === 'PLAN_MUHASEBE',
    canUserAdmin: false,
  }
}

const MUTABAKAT_DIFF_LIMIT_SETTING_KEY = 'MutabakatDiffLimitTl'
const DEFAULT_MUTABAKAT_DIFF_LIMIT_TL = 0.01

function normalizeMutabakatDiffLimitTl(value: unknown, fallback = DEFAULT_MUTABAKAT_DIFF_LIMIT_TL) {
  const raw = toNumberFlexible(value) ?? toNumberOrUndef(value)
  if (raw == null || !Number.isFinite(raw)) return fallback
  const clamped = Math.max(0, raw)
  return Math.round(clamped * 100) / 100
}

function normalizePermissions(input: unknown, fallback: ScreenPermissions): ScreenPermissions {
  const obj = (input && typeof input === 'object' ? input : null) as Record<string, unknown> | null
  if (!obj) return fallback
  return {
    canMain: typeof obj.canMain === 'boolean' ? obj.canMain : fallback.canMain,
    canMutabakat: typeof obj.canMutabakat === 'boolean' ? obj.canMutabakat : fallback.canMutabakat,
    canBayiHavaleMatch:
      typeof obj.canBayiHavaleMatch === 'boolean' ? obj.canBayiHavaleMatch : fallback.canBayiHavaleMatch,
    canPositionRepresentative:
      typeof obj.canPositionRepresentative === 'boolean'
        ? obj.canPositionRepresentative
        : fallback.canPositionRepresentative,
    canNetsisAktarim: typeof obj.canNetsisAktarim === 'boolean' ? obj.canNetsisAktarim : fallback.canNetsisAktarim,
    canUserAdmin: typeof obj.canUserAdmin === 'boolean' ? obj.canUserAdmin : fallback.canUserAdmin,
  }
}

async function upsertUserPermissions(
  pool: mssql.ConnectionPool,
  userName: string,
  permissions: ScreenPermissions,
  actorUserName: string | null,
) {
  await pool
    .request()
    .input('UserName', mssql.NVarChar(64), userName)
    .input('CanMain', mssql.Bit, permissions.canMain)
    .input('CanMutabakat', mssql.Bit, permissions.canMutabakat)
    .input('CanBayiHavaleMatch', mssql.Bit, permissions.canBayiHavaleMatch)
    .input('CanPositionRepresentative', mssql.Bit, permissions.canPositionRepresentative)
    .input('CanNetsisAktarim', mssql.Bit, permissions.canNetsisAktarim)
    .input('CanUserAdmin', mssql.Bit, permissions.canUserAdmin)
    .input('UpdatedBy', mssql.NVarChar(64), actorUserName).query(`
MERGE dbo.UserScreenPermissions WITH (HOLDLOCK) AS t
USING (SELECT
  @UserName AS UserName,
  @CanMain AS CanMain,
  @CanMutabakat AS CanMutabakat,
  @CanBayiHavaleMatch AS CanBayiHavaleMatch,
  @CanPositionRepresentative AS CanPositionRepresentative,
  @CanNetsisAktarim AS CanNetsisAktarim,
  @CanUserAdmin AS CanUserAdmin,
  @UpdatedBy AS UpdatedBy
) AS s
ON t.UserName = s.UserName
WHEN MATCHED THEN
  UPDATE SET
    CanMain = s.CanMain,
    CanMutabakat = s.CanMutabakat,
    CanBayiHavaleMatch = s.CanBayiHavaleMatch,
    CanPositionRepresentative = s.CanPositionRepresentative,
    CanNetsisAktarim = s.CanNetsisAktarim,
    CanUserAdmin = s.CanUserAdmin,
    UpdatedBy = s.UpdatedBy,
    UpdatedAt = SYSUTCDATETIME()
WHEN NOT MATCHED THEN
  INSERT (UserName, CanMain, CanMutabakat, CanBayiHavaleMatch, CanPositionRepresentative, CanNetsisAktarim, CanUserAdmin, UpdatedBy)
  VALUES (s.UserName, s.CanMain, s.CanMutabakat, s.CanBayiHavaleMatch, s.CanPositionRepresentative, s.CanNetsisAktarim, s.CanUserAdmin, s.UpdatedBy);
`)
}

async function verifyUser(pool: mssql.ConnectionPool, userName: string, password: string) {
  const r = await pool.request().input('UserName', mssql.NVarChar(64), userName).query(`
SELECT TOP 1
  u.UserName,
  u.PasswordSalt,
  u.PasswordHash,
  u.IsActive,
  u.IsAdmin,
  u.RoleCode,
  p.CanMain,
  p.CanMutabakat,
  p.CanBayiHavaleMatch,
  p.CanPositionRepresentative,
  p.CanNetsisAktarim,
  p.CanUserAdmin
FROM dbo.Users u
LEFT JOIN dbo.UserScreenPermissions p ON p.UserName = u.UserName
WHERE u.UserName = @UserName
`)

  const row = r.recordset?.[0] as
    | {
        UserName: string
        PasswordSalt: Buffer
        PasswordHash: Buffer
        IsActive: boolean
        IsAdmin: boolean
        RoleCode: string | null
        CanMain: boolean | null
        CanMutabakat: boolean | null
        CanBayiHavaleMatch: boolean | null
        CanPositionRepresentative: boolean | null
        CanNetsisAktarim: boolean | null
        CanUserAdmin: boolean | null
      }
    | undefined

  // Kullanıcı yoksa da aynı hesap yapılır; cevap süresinden hangi adların var olduğu anlaşılmasın.
  const computed = await hashPassword(password, row?.PasswordSalt ?? Buffer.alloc(16))
  if (!row || !row.IsActive) return null
  if (!crypto.timingSafeEqual(computed, row.PasswordHash)) return null
  const roleCode = normalizeRoleCode(String(row.RoleCode ?? (row.IsAdmin ? 'ADMIN' : 'SHEF')))
  const defaults = defaultPermissionsForRole(roleCode)
  const permissions = {
    canMain: row.CanMain == null ? defaults.canMain : Boolean(row.CanMain),
    canMutabakat: row.CanMutabakat == null ? defaults.canMutabakat : Boolean(row.CanMutabakat),
    canBayiHavaleMatch: row.CanBayiHavaleMatch == null ? defaults.canBayiHavaleMatch : Boolean(row.CanBayiHavaleMatch),
    canPositionRepresentative:
      row.CanPositionRepresentative == null
        ? defaults.canPositionRepresentative
        : Boolean(row.CanPositionRepresentative),
    canNetsisAktarim: row.CanNetsisAktarim == null ? defaults.canNetsisAktarim : Boolean(row.CanNetsisAktarim),
    canUserAdmin: row.CanUserAdmin == null ? defaults.canUserAdmin : Boolean(row.CanUserAdmin),
  }
  return { userName: row.UserName, roleCode, isAdmin: roleCode === 'ADMIN', permissions }
}

async function createUser(
  pool: mssql.ConnectionPool,
  userName: string,
  password: string,
  roleCode: RoleCode,
  permissions: ScreenPermissions,
  actorUserName: string | null,
) {
  const salt = crypto.randomBytes(16)
  const hash = await hashPassword(password, salt)
  await pool
    .request()
    .input('UserName', mssql.NVarChar(64), userName)
    .input('PasswordSalt', mssql.VarBinary(16), salt)
    .input('PasswordHash', mssql.VarBinary(32), hash)
    .input('IsAdmin', mssql.Bit, roleCode === 'ADMIN')
    .input('RoleCode', mssql.NVarChar(32), roleCode)
    .input('SifreZamani', mssql.BigInt, Date.now())
    .query(
      'INSERT INTO dbo.Users (UserName, PasswordSalt, PasswordHash, IsAdmin, RoleCode, SifreZamani) VALUES (@UserName, @PasswordSalt, @PasswordHash, @IsAdmin, @RoleCode, @SifreZamani)',
    )
  await upsertUserPermissions(pool, userName, permissions, actorUserName)
}

// ---------------------------------------------------------------------------
// Kimlik doğrulama
// ---------------------------------------------------------------------------
// Giriş başarılı olunca HMAC ile imzalanmış bir token verilir. Her /api isteğinde
// middleware token'ı doğrular ve `x-user` header'ını doğrulanmış kullanıcı adıyla
// yeniden yazar; istemcinin gönderdiği `x-user` değeri hiçbir zaman güvenilmez.

const MIN_AUTH_SECRET_LENGTH = 32
const MIN_ADMIN_SECRET_LENGTH = 24

const authTokenKey = (() => {
  if (env.authTokenSecret.length >= MIN_AUTH_SECRET_LENGTH) return env.authTokenSecret
  process.stderr.write(
    `[auth] AUTH_TOKEN_SECRET tanımlı değil ya da ${MIN_AUTH_SECRET_LENGTH} karakterden kısa; ` +
      'geçici rastgele anahtar kullanılıyor (sunucu yeniden başlayınca tüm oturumlar düşer).\n',
  )
  return crypto.randomBytes(48).toString('base64url')
})()

const adminSecretEnabled = (() => {
  const s = env.adminSecret
  if (!s) return false
  if (s.length < MIN_ADMIN_SECRET_LENGTH || /changeme/i.test(s)) {
    process.stderr.write(
      `[auth] ADMIN_SECRET zayıf (en az ${MIN_ADMIN_SECRET_LENGTH} karakter, varsayılan değer olmamalı); anahtarla erişim kapatıldı.\n`,
    )
    return false
  }
  return true
})()

function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb)
}

function isAdminSecretValid(provided: string) {
  return adminSecretEnabled && !!provided && safeEqual(provided, env.adminSecret)
}

function signAuthPayload(payloadB64: string) {
  return crypto.createHmac('sha256', authTokenKey).update(payloadB64).digest('base64url')
}

function issueAuthToken(userName: string) {
  const payload = { u: userName, iat: Date.now(), exp: Date.now() + env.authTokenTtlMs }
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return `${payloadB64}.${signAuthPayload(payloadB64)}`
}

function verifyAuthToken(token: string): { ad: string; verildi: number } | null {
  const [payloadB64, sig, extra] = token.split('.')
  if (!payloadB64 || !sig || extra !== undefined) return null
  if (!safeEqual(sig, signAuthPayload(payloadB64))) return null
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as { u?: unknown; iat?: unknown; exp?: unknown }
    if (typeof payload.u !== 'string' || !payload.u.trim()) return null
    if (typeof payload.exp !== 'number' || payload.exp < Date.now()) return null
    return { ad: payload.u, verildi: typeof payload.iat === 'number' ? payload.iat : 0 }
  } catch {
    return null
  }
}

// Pasif yapılan / silinen kullanıcının token'ı en geç bu süre sonra reddedilir.
const ACTIVE_USER_CACHE_MS = 30_000
const activeUserCache = new Map<string, { active: boolean; temsilci: Temsilci | null; ekranlar: EkranIzinleri | null; sifreZamani: number; at: number }>()

async function ekranIzinleriOku(pool: mssql.ConnectionPool, userName: string, roleCode: RoleCode): Promise<EkranIzinleri> {
  const r = await pool.request().input('UserName', mssql.NVarChar(64), userName).query(`
SELECT CanMain AS canMain, CanMutabakat AS canMutabakat, CanBayiHavaleMatch AS canBayiHavaleMatch, CanPositionRepresentative AS canPositionRepresentative, CanNetsisAktarim AS canNetsisAktarim
FROM dbo.UserScreenPermissions WHERE UserName = @UserName`)
  const kayit = Object.entries((r.recordset?.[0] ?? {}) as Record<string, boolean | null>).filter(([, x]) => x != null)
  return { ...defaultPermissionsForRole(roleCode), ...Object.fromEntries(kayit) }
}

async function oturumDurumu(userName: string) {
  const key = userName.toLowerCase()
  const hit = activeUserCache.get(key)
  if (hit && Date.now() - hit.at < ACTIVE_USER_CACHE_MS) return hit
  const pool = await getPool()
  const r = await requireActiveUser(pool, userName)
  const temsilci = r.roleCode === 'TEMSILCI' ? { pozisyonlar: (await pozisyonlariOku(pool)).get(key) ?? [] } : null
  // Yöneticiye her ekran açıktır; temsilcinin yapabildikleri temsilci.ts içindedir.
  const ekranlar = r.isAdmin || temsilci ? null : await ekranIzinleriOku(pool, userName, r.roleCode)
  const durum = { active: r.active, temsilci, ekranlar, sifreZamani: r.sifreZamani, at: Date.now() }
  activeUserCache.set(key, durum)
  return durum
}

// Giriş denemesi sınırı: bir adresten aynı kullanıcı adına 10, bütün adlara toplam 50 hatalı deneme.
// Ada göre toplam sınır yoktur; dışarıdan biri başkasının girişini kilitleyemesin.
const LOGIN_MAX_FAILURES = 10
const LOGIN_MAX_FAILURES_PER_IP = 50
const LOGIN_WINDOW_MS = 15 * 60 * 1000
const loginFailures = new Map<string, { count: number; resetAt: number }>()

function loginThrottleKey(req: express.Request, userName: string) {
  return `${req.ip ?? ''}|${userName.toLowerCase()}`
}

function isLoginThrottled(key: string, sinir: number) {
  const e = loginFailures.get(key)
  if (!e) return false
  if (e.resetAt < Date.now()) {
    loginFailures.delete(key)
    return false
  }
  return e.count >= sinir
}

function recordLoginFailure(key: string) {
  const now = Date.now()
  // Süresi geçen kayıtlar birikmesin.
  if (loginFailures.size > 5000) for (const [k, v] of loginFailures) if (v.resetAt < now) loginFailures.delete(k)
  const e = loginFailures.get(key)
  if (!e || e.resetAt < now) loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS })
  else e.count += 1
}

const PUBLIC_API_PATHS = new Set(['/api/health', '/api/health/veritabani', '/api/auth/login'])

// Veritabanı sürücüsünün metni tablo ve sunucu adları içerir; kayda yazılır, kullanıcıya gösterilmez.
const TEKNIK_HATA = 
  /\[Microsoft\]|SQL Server|(?:object|column) name|login failed|constraint|previous errors|deadlock|incorrect syntax|conversion failed|cannot insert|permission was denied|truncated|transaction|request failed|ECONN|ETIMEOUT|ESOCKET/i
const GENEL_HATA = 'Beklenmeyen bir veritabanı hatası oldu. Yeniden deneyin; sürerse yöneticinize haber verin.'

const app = express()
app.disable('x-powered-by')
app.use((req, res, next) => {
  const gonder = res.send.bind(res)
  res.send = (govde) => {
    if (res.statusCode !== 500 || typeof govde !== 'string' || !TEKNIK_HATA.test(govde)) return gonder(govde)
    console.error(`${req.method} ${req.path}:`, govde)
    return gonder(GENEL_HATA)
  }
  next()
})
// nginx arkasında çalışırken gerçek istemci IP'si (giriş sınırlaması için).
app.set('trust proxy', 'loopback, uniquelocal')
app.use(
  cors({
    origin: env.corsOrigins.length > 0 ? env.corsOrigins : false,
  }),
)
app.use(express.json({ limit: '2mb' }))

const yedekKapi = yedekKapisi()
app.use('/api', yedekKapi.kapi)
app.use('/api', async (req, res, next) => {
  // İstemcinin gönderdiği kimlik bilgisine asla güvenme.
  delete req.headers['x-user']

  // Kullanıcı pasifleştirilir / silinirse önbellekteki durumu hemen düşür.
  if (req.method !== 'GET' && req.path.startsWith('/users')) {
    res.on('finish', () => activeUserCache.clear())
  }

  const fullPath = req.baseUrl + req.path
  if (PUBLIC_API_PATHS.has(fullPath)) {
    next()
    return
  }

  const auth = String(req.header('authorization') ?? '')
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : ''
  const oturum = bearer ? verifyAuthToken(bearer) : null
  const userName = oturum?.ad

  if (userName) {
    try {
      const durum = await oturumDurumu(userName)
      if (!durum.active || (oturum?.verildi ?? 0) < durum.sifreZamani) {
        res.status(401).send('Oturum geçersiz')
        return
      }
      if (durum.temsilci) {
        const engel = temsilciEngeli(durum.temsilci, req)
        if (engel) {
          res.status(403).send(engel)
          return
        }
        res.locals.temsilci = durum.temsilci
      }
      const kapali = durum.ekranlar && ekranEngeli(durum.ekranlar, req.method, req.path)
      if (kapali) {
        res.status(403).send(kapali)
        return
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
      res.status(503).send(msg)
      return
    }
    req.headers['x-user'] = userName
    next()
    return
  }

  // Token yoksa yalnızca geçerli yönetici anahtarı (ilk kurulum / acil durum) kabul edilir.
  if (isAdminSecretValid(String(req.header('x-admin-secret') ?? ''))) {
    next()
    return
  }

  res.status(401).send('Oturum gerekli')
})

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

// Girişsiz açıktır; cevap kısa süre saklanır, arka arkaya istek veritabanını yormaz.
let sonBakis: { an: number; sonuc: Promise<boolean> } | null = null
/** İzleme için: veritabanına ulaşılamıyorsa 503. Ayrıntı vermez. */
app.get('/api/health/veritabani', async (_req, res) => {
  if (!sonBakis || Date.now() - sonBakis.an > 10_000)
    sonBakis = {
      an: Date.now(),
      sonuc: getPool()
        .then((p) => p.request().query('SELECT 1 AS n'))
        .then(
          () => true,
          (e: unknown) => {
            console.error('Veritabanı denetimi:', e instanceof Error ? e.message : e)
            return false
          },
        ),
    }
  const ok = await sonBakis.sonuc
  res.status(ok ? 200 : 503).json({ ok })
})

async function requireActiveUser(pool: mssql.ConnectionPool, userName: string) {
  const r = await pool
    .request()
    .input('UserName', mssql.NVarChar(64), userName)
    .query('SELECT TOP 1 IsActive, IsAdmin, RoleCode, SifreZamani FROM dbo.Users WHERE UserName = @UserName')
  const row = r.recordset?.[0] as { IsActive: boolean; IsAdmin: boolean; RoleCode: string | null; SifreZamani: string | number | null } | undefined
  const roleCode = normalizeRoleCode(String(row?.RoleCode ?? (row?.IsAdmin ? 'ADMIN' : 'SHEF')))
  return { active: !!row?.IsActive, isAdmin: roleCode === 'ADMIN', roleCode, sifreZamani: Number(row?.SifreZamani ?? 0) }
}

async function requireAdminUser(pool: mssql.ConnectionPool, userName: string) {
  const r = await requireActiveUser(pool, userName)
  return r.active && r.isAdmin
}

async function getMutabakatDiffLimitTl(pool: mssql.ConnectionPool) {
  const r = await pool
    .request()
    .input('SettingKey', mssql.NVarChar(64), MUTABAKAT_DIFF_LIMIT_SETTING_KEY)
    .query('SELECT TOP 1 SettingValue FROM dbo.AppSettings WHERE SettingKey = @SettingKey')
  const row = r.recordset?.[0] as { SettingValue?: unknown } | undefined
  return normalizeMutabakatDiffLimitTl(row?.SettingValue, DEFAULT_MUTABAKAT_DIFF_LIMIT_TL)
}

async function upsertMutabakatDiffLimitTl(pool: mssql.ConnectionPool, value: number, updatedBy: string) {
  const normalized = normalizeMutabakatDiffLimitTl(value, DEFAULT_MUTABAKAT_DIFF_LIMIT_TL)
  await pool
    .request()
    .input('SettingKey', mssql.NVarChar(64), MUTABAKAT_DIFF_LIMIT_SETTING_KEY)
    .input('SettingValue', mssql.NVarChar(256), String(normalized))
    .input('UpdatedBy', mssql.NVarChar(64), updatedBy).query(`
MERGE dbo.AppSettings WITH (HOLDLOCK) AS t
USING (SELECT @SettingKey AS SettingKey, @SettingValue AS SettingValue, @UpdatedBy AS UpdatedBy) AS s
ON t.SettingKey = s.SettingKey
WHEN MATCHED THEN
  UPDATE SET SettingValue = s.SettingValue, UpdatedBy = s.UpdatedBy, UpdatedAt = SYSUTCDATETIME()
WHEN NOT MATCHED THEN
  INSERT (SettingKey, SettingValue, UpdatedBy)
  VALUES (s.SettingKey, s.SettingValue, s.UpdatedBy);
`)
  return normalized
}

app.get('/api/settings/cash-devices', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }
    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }
    const rr = await pool.request().query(`
SELECT DepotCode, DeviceIp, DeviceUser, UpdatedBy, UpdatedAt
FROM dbo.DepotCashDeviceSettings
ORDER BY DepotCode
`)
    const settings = (rr.recordset ?? []).map((row: any) => ({
      depotCode: String(row.DepotCode ?? '').trim(),
      deviceIp: String(row.DeviceIp ?? '').trim(),
      deviceUser: String(row.DeviceUser ?? '').trim(),
      updatedBy: row.UpdatedBy ? String(row.UpdatedBy) : undefined,
      updatedAt: row.UpdatedAt ? new Date(row.UpdatedAt).toISOString() : undefined,
    }))
    res.json({ ok: true, settings })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.put('/api/settings/cash-devices', async (req, res) => {
  try {
    const actor = String(req.header('x-user') ?? '').trim()
    if (!actor) {
      res.status(401).send('Yetkisiz')
      return
    }
    const depotCode = normalizeDepotCode(req.body?.depotCode)
    const creds = normalizeDeviceCredentials({
      ip: req.body?.deviceIp,
      user: req.body?.deviceUser,
      password: req.body?.devicePassword,
    })
    if (!depotCode || !creds.ip || !creds.user || !creds.password) {
      res.status(400).send('Eksik alan')
      return
    }
    const gecersiz = cihazBilgisiHatasi(creds)
    if (gecersiz) {
      res.status(400).send(gecersiz)
      return
    }
    const pool = await getPool()
    await ensureSchema(pool)
    const ok = await requireAdminUser(pool, actor)
    if (!ok) {
      res.status(403).send('Yetkisiz')
      return
    }
    await pool
      .request()
      .input('DepotCode', mssql.NVarChar(32), depotCode)
      .input('DeviceIp', mssql.NVarChar(128), creds.ip)
      .input('DeviceUser', mssql.NVarChar(64), creds.user)
      .input('DevicePassword', mssql.NVarChar(128), creds.password)
      .input('UpdatedBy', mssql.NVarChar(64), actor).query(`
MERGE dbo.DepotCashDeviceSettings WITH (HOLDLOCK) AS t
USING (SELECT @DepotCode AS DepotCode, @DeviceIp AS DeviceIp, @DeviceUser AS DeviceUser, @DevicePassword AS DevicePassword, @UpdatedBy AS UpdatedBy) AS s
ON t.DepotCode = s.DepotCode
WHEN MATCHED THEN
  UPDATE SET DeviceIp = s.DeviceIp, DeviceUser = s.DeviceUser, DevicePassword = s.DevicePassword, UpdatedBy = s.UpdatedBy, UpdatedAt = SYSUTCDATETIME()
WHEN NOT MATCHED THEN
  INSERT (DepotCode, DeviceIp, DeviceUser, DevicePassword, UpdatedBy)
  VALUES (s.DepotCode, s.DeviceIp, s.DeviceUser, s.DevicePassword, s.UpdatedBy);
`)
    res.json({ ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

// Verilen adrese sunucudan bağlantı açtığı için yalnızca yönetici kullanır.
app.post('/api/settings/cash-devices/test', async (req, res) => {
  try {
    const pool = await getPool()
    await ensureSchema(pool)
    if (!(await requireAdminUser(pool, String(req.header('x-user') ?? '').trim()))) {
      res.status(403).send('Yetkisiz')
      return
    }
    const creds = normalizeDeviceCredentials({
      ip: req.body?.deviceIp,
      user: req.body?.deviceUser,
      password: req.body?.devicePassword,
    })
    const gecersiz = !creds.ip || !creds.user || !creds.password ? 'Eksik alan' : cihazBilgisiHatasi(creds)
    if (gecersiz) {
      res.status(400).send(gecersiz)
      return
    }
    const today = new Date().toISOString().slice(0, 10)
    const receipts = await fetchKisanReceiptsFromDevice({
      ip: creds.ip,
      user: creds.user,
      password: creds.password,
      dateYmd: today,
    })
    res.json({ ok: true, count: receipts.length })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Baglanti test edilemedi'
    res.status(500).send(msg)
  }
})

app.get('/api/cash-counts/receipts', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }
    const parsedDate = parseQueryDate(req.query.date)
    const dateText = parsedDate.ok && parsedDate.date ? parsedDate.date.toISOString().slice(0, 10) : ''
    const depotCode = normalizeDepotCode(req.query.depot)
    const positionCode = String(req.query.position ?? '').trim()
    if (!dateText || !depotCode || !positionCode) {
      res.status(400).send('Tarih, depo ve pozisyon zorunlu')
      return
    }
    const excludeParsed = parseQueryDate(req.query.excludeSourceFileDate)
    const excludeDate = excludeParsed.ok && excludeParsed.date ? excludeParsed.date : parsedDate.date!
    const excludeDepot = normalizeDepotCode(req.query.excludeDepot) || depotCode
    const excludePosition = String(req.query.excludePosition ?? '').trim() || positionCode

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const deviceRes = await pool
      .request()
      .input('DepotCode', mssql.NVarChar(32), depotCode)
      .query(
        'SELECT TOP 1 DeviceIp, DeviceUser, DevicePassword FROM dbo.DepotCashDeviceSettings WHERE DepotCode = @DepotCode',
      )
    const drow = deviceRes.recordset?.[0] as
      | { DeviceIp?: unknown; DeviceUser?: unknown; DevicePassword?: unknown }
      | undefined
    const creds = normalizeDeviceCredentials({
      ip: drow?.DeviceIp,
      user: drow?.DeviceUser,
      password: drow?.DevicePassword,
    })
    if (!creds.ip || !creds.user || !creds.password) {
      res.status(400).send('Bu depo icin cihaz ayari bulunamadi')
      return
    }

    const rawReceipts = await fetchKisanReceiptsFromDevice({
      ip: creds.ip,
      user: creds.user,
      password: creds.password,
      dateYmd: dateText,
    })
    const usedRes = await pool
      .request()
      .input('DeviceIp', mssql.NVarChar(128), creds.ip)
      .input('SourceFileDate', mssql.Date, excludeDate)
      .input('DepotCode', mssql.NVarChar(32), excludeDepot)
      .input('PositionCode', mssql.NVarChar(64), excludePosition).query(`
SELECT ReceiptId, ReceiptDateTime
FROM dbo.MutabakatCashReceiptUsageItems
WHERE DeviceIp = @DeviceIp
  AND NOT (SourceFileDate = @SourceFileDate AND DepotCode = @DepotCode AND PositionCode = @PositionCode)
`)
    const usedIds = new Set<string>()
    for (const r of usedRes.recordset ?? []) {
      const receiptId = String((r as any)?.ReceiptId ?? '').trim()
      const receiptDate = (r as any)?.ReceiptDateTime
      const receiptDateIso = receiptDate instanceof Date ? receiptDate.toISOString() : String(receiptDate ?? '').trim()
      const variants = buildReceiptIdVariants({ rawId: receiptId, transactionDateTime: receiptDateIso })
      for (const v of variants) usedIds.add(v)
    }
    const receipts = rawReceipts
      .filter((r) => {
        const variants = buildReceiptIdVariants({ rawId: r.id, transactionDateTime: r.time })
        if (variants.size === 0) return false
        const receiptDateKey = String(r.date_key ?? '').trim()
        // XML tarih parse edilemezse date_key bos/Unknown gelebilir.
        // Dosya adi zaten istenen gun (dateText) ile filtrelendigi icin bu durumda fişi eleme.
        if (receiptDateKey && receiptDateKey !== 'Unknown' && receiptDateKey !== dateText) return false
        for (const v of variants) {
          if (usedIds.has(v)) return false
        }
        return true
      })
      .map((r) => ({
        counterId: buildCounterId({ rawId: r.id, transactionDateTime: r.time }),
        receiptId: buildCounterId({ rawId: r.id, transactionDateTime: r.time }),
        deviceIp: creds.ip,
        transactionDateTime: String(r.time ?? '').trim(),
        displayTime: String(r.display_time ?? '').trim(),
        autoNo: String(r.auto_no ?? '').trim(),
        sequenceNo: Number(r.daily_seq ?? 0) || 0,
        totalAmount: Number(r.total_val ?? 0) || 0,
        totalQty: Number(r.total_qty ?? 0) || 0,
        banknoteCounts: mapReceiptBanknotes(r.details),
      }))
    res.json({ ok: true, receipts })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.get('/api/settings/mutabakat', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }
    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }
    const diffLimitTl = await getMutabakatDiffLimitTl(pool)
    res.json({ ok: true, settings: { diffLimitTl } })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.put('/api/settings/mutabakat', async (req, res) => {
  try {
    const actor = String(req.header('x-user') ?? '').trim()
    if (!actor) {
      res.status(401).send('Yetkisiz')
      return
    }
    const diffLimitRaw = toNumberFlexible(req.body?.diffLimitTl) ?? toNumberOrUndef(req.body?.diffLimitTl)
    if (diffLimitRaw == null || !Number.isFinite(diffLimitRaw) || diffLimitRaw < 0) {
      res.status(400).send('Geçersiz limit')
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const ok = await requireAdminUser(pool, actor)
    if (!ok) {
      res.status(403).send('Yetkisiz')
      return
    }

    const diffLimitTl = await upsertMutabakatDiffLimitTl(pool, diffLimitRaw, actor)
    res.json({ ok: true, settings: { diffLimitTl } })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.post('/api/auth/login', async (req, res) => {
  try {
    const userName = String(req.body?.userName ?? '').trim()
    const password = String(req.body?.password ?? '')
    if (!userName || !password) {
      res.status(400).send('Eksik alan')
      return
    }

    const throttleKey = loginThrottleKey(req, userName)
    const ipKey = `${req.ip ?? ''}|`
    if (isLoginThrottled(throttleKey, LOGIN_MAX_FAILURES) || isLoginThrottled(ipKey, LOGIN_MAX_FAILURES_PER_IP)) {
      res.status(429).send('Çok fazla hatalı deneme. Lütfen 15 dakika sonra tekrar deneyin.')
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const info = await verifyUser(pool, userName, password)
    if (!info) {
      recordLoginFailure(throttleKey)
      recordLoginFailure(ipKey)
      res.status(401).send('Hatalı kullanıcı adı/şifre')
      return
    }
    loginFailures.delete(throttleKey)
    activeUserCache.delete(info.userName.toLowerCase())
    res.json({
      ok: true,
      userName: info.userName,
      isAdmin: info.isAdmin,
      roleCode: info.roleCode,
      permissions: info.permissions,
      token: issueAuthToken(info.userName),
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.post('/api/ui-events', async (req, res) => {
  try {
    const actor = String(req.header('x-user') ?? '').trim() || null
    const eventType = String(req.body?.type ?? '')
      .trim()
      .toLowerCase()
    const message = String(req.body?.message ?? '').trim()
    const context = req.body?.context
    if ((eventType !== 'success' && eventType !== 'error' && eventType !== 'info') || !message) {
      res.status(400).send('Eksik alan')
      return
    }
    const contextJson =
      context && typeof context === 'object'
        ? (() => {
            try {
              const s = JSON.stringify(context)
              return s.length > 10000 ? s.slice(0, 10000) : s
            } catch {
              return null
            }
          })()
        : null

    const pool = await getPool()
    await ensureSchema(pool)
    await pool
      .request()
      .input('UserName', mssql.NVarChar(64), actor)
      .input('EventType', mssql.NVarChar(16), eventType)
      .input('Message', mssql.NVarChar(1024), message.slice(0, 1024))
      .input('ContextJson', mssql.NVarChar(mssql.MAX), contextJson)
      .query(
        'INSERT INTO dbo.UiEventLog (UserName, EventType, Message, ContextJson) VALUES (@UserName, @EventType, @Message, @ContextJson)',
      )
    res.json({ ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

const pozisyonListesi = (x: unknown) => (Array.isArray(x) ? Array.from(new Set(x.map((p) => String(p ?? '').trim()).filter(Boolean))) : [])

app.post('/api/users', async (req, res) => {
  try {
    const secret = String(req.header('x-admin-secret') ?? '')
    const isSecretOk = isAdminSecretValid(secret)
    const actor = String(req.header('x-user') ?? '').trim()

    const userName = String(req.body?.userName ?? '').trim()
    const password = String(req.body?.password ?? '')
    const roleCode = normalizeRoleCode(String(req.body?.roleCode ?? (Boolean(req.body?.isAdmin) ? 'ADMIN' : 'SHEF')))
    // Temsilcinin ekranları sabittir; istekle genişletilemez.
    const permissions = normalizePermissions(roleCode === 'TEMSILCI' ? null : req.body?.permissions, defaultPermissionsForRole(roleCode))
    if (!userName || !password) {
      res.status(400).send('Eksik alan')
      return
    }
    if (password.length < EN_KISA_SIFRE) {
      res.status(400).send(SIFRE_KISA)
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)

    if (!isSecretOk) {
      if (!actor) {
        res.status(401).send('Yetkisiz')
        return
      }
      const ok = await requireAdminUser(pool, actor)
      if (!ok) {
        res.status(403).send('Yetkisiz')
        return
      }
    }

    const pozisyonlar = pozisyonListesi(req.body?.pozisyonlar)
    if (roleCode === 'TEMSILCI' && pozisyonlar.length === 0) {
      res.status(400).send('Temsilci için en az bir pozisyon seçin')
      return
    }
    const ayni = await pool.request().input('UserName', mssql.NVarChar(64), userName).query('SELECT 1 AS n FROM dbo.Users WHERE UserName = @UserName')
    if (ayni.recordset?.length) {
      res.status(409).send('Bu kullanıcı adı zaten var')
      return
    }
    await pozisyonlariYaz(pool, userName, roleCode === 'TEMSILCI' ? pozisyonlar : [])
    await createUser(pool, userName, password, roleCode, permissions, actor || null)
    res.json({ ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.get('/api/users', async (req, res) => {
  try {
    const secret = String(req.header('x-admin-secret') ?? '')
    const isSecretOk = isAdminSecretValid(secret)
    const actor = String(req.header('x-user') ?? '').trim()

    const pool = await getPool()
    await ensureSchema(pool)

    if (!isSecretOk) {
      if (!actor) {
        res.status(401).send('Yetkisiz')
        return
      }
      const ok = await requireAdminUser(pool, actor)
      if (!ok) {
        res.status(403).send('Yetkisiz')
        return
      }
    }

    const r = await pool.request().query(`
SELECT
  u.UserName,
  u.IsAdmin,
  u.IsActive,
  u.RoleCode,
  u.CreatedAt,
  p.CanMain,
  p.CanMutabakat,
  p.CanBayiHavaleMatch,
  p.CanPositionRepresentative,
  p.CanNetsisAktarim,
  p.CanUserAdmin
FROM dbo.Users u
LEFT JOIN dbo.UserScreenPermissions p ON p.UserName = u.UserName
ORDER BY u.UserName
`)
    const pozisyonlar = await pozisyonlariOku(pool)
    const users = (r.recordset ?? []).map((row) => {
      const roleCode = normalizeRoleCode(String(row.RoleCode ?? (row.IsAdmin ? 'ADMIN' : 'SHEF')))
      const defaults = defaultPermissionsForRole(roleCode)
      return {
        userName: String(row.UserName ?? ''),
        roleCode,
        isAdmin: roleCode === 'ADMIN',
        isActive: Boolean(row.IsActive),
        pozisyonlar: pozisyonlar.get(String(row.UserName ?? '').toLowerCase()) ?? [],
        createdAt: row.CreatedAt ? new Date(row.CreatedAt).toISOString() : undefined,
        permissions: {
          canMain: row.CanMain == null ? defaults.canMain : Boolean(row.CanMain),
          canMutabakat: row.CanMutabakat == null ? defaults.canMutabakat : Boolean(row.CanMutabakat),
          canBayiHavaleMatch:
            row.CanBayiHavaleMatch == null ? defaults.canBayiHavaleMatch : Boolean(row.CanBayiHavaleMatch),
          canPositionRepresentative:
            row.CanPositionRepresentative == null
              ? defaults.canPositionRepresentative
              : Boolean(row.CanPositionRepresentative),
          canNetsisAktarim: row.CanNetsisAktarim == null ? defaults.canNetsisAktarim : Boolean(row.CanNetsisAktarim),
          canUserAdmin: row.CanUserAdmin == null ? defaults.canUserAdmin : Boolean(row.CanUserAdmin),
        },
      }
    })
    res.json({ ok: true, users })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.put('/api/users/:userName', async (req, res) => {
  try {
    const actor = String(req.header('x-user') ?? '').trim()
    if (!actor) {
      res.status(401).send('Yetkisiz')
      return
    }
    const targetUserName = String(req.params.userName ?? '').trim()
    if (!targetUserName) {
      res.status(400).send('Eksik alan')
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const ok = await requireAdminUser(pool, actor)
    if (!ok) {
      res.status(403).send('Yetkisiz')
      return
    }

    const roleCode = normalizeRoleCode(String(req.body?.roleCode ?? 'SHEF'))
    // Temsilcinin ekranları sabittir; istekle genişletilemez.
    const permissions = normalizePermissions(roleCode === 'TEMSILCI' ? null : req.body?.permissions, defaultPermissionsForRole(roleCode))
    const isActiveRaw = req.body?.isActive
    const isActive = typeof isActiveRaw === 'boolean' ? isActiveRaw : true
    // Boşsa şifre değişmez. Yeni şifre verilince kullanıcının bütün cihazlardaki oturumu kapanır.
    const yeniSifre = typeof req.body?.password === 'string' ? req.body.password : ''
    if (yeniSifre && yeniSifre.length < EN_KISA_SIFRE) {
      res.status(400).send(SIFRE_KISA)
      return
    }
    const pozisyonlar = pozisyonListesi(req.body?.pozisyonlar)
    if (roleCode === 'TEMSILCI' && pozisyonlar.length === 0) {
      res.status(400).send('Temsilci için en az bir pozisyon seçin')
      return
    }

    await pool
      .request()
      .input('UserName', mssql.NVarChar(64), targetUserName)
      .input('IsAdmin', mssql.Bit, roleCode === 'ADMIN')
      .input('RoleCode', mssql.NVarChar(32), roleCode)
      .input('IsActive', mssql.Bit, isActive).query(`
UPDATE dbo.Users
SET
  IsAdmin = @IsAdmin,
  RoleCode = @RoleCode,
  IsActive = @IsActive
WHERE UserName = @UserName
`)
    if (yeniSifre) {
      const salt = crypto.randomBytes(16)
      await pool
        .request()
        .input('UserName', mssql.NVarChar(64), targetUserName)
        .input('Salt', mssql.VarBinary(16), salt)
        .input('Hash', mssql.VarBinary(32), await hashPassword(yeniSifre, salt))
        .input('SifreZamani', mssql.BigInt, Date.now())
        .query('UPDATE dbo.Users SET PasswordSalt = @Salt, PasswordHash = @Hash, SifreZamani = @SifreZamani WHERE UserName = @UserName')
    }

    await upsertUserPermissions(pool, targetUserName, permissions, actor)
    await pozisyonlariYaz(pool, targetUserName, roleCode === 'TEMSILCI' ? pozisyonlar : [])
    res.json({ ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.delete('/api/users/:userName', async (req, res) => {
  try {
    const actor = String(req.header('x-user') ?? '').trim()
    if (!actor) {
      res.status(401).send('Yetkisiz')
      return
    }
    const targetUserName = String(req.params.userName ?? '').trim()
    if (!targetUserName) {
      res.status(400).send('Eksik alan')
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const ok = await requireAdminUser(pool, actor)
    if (!ok) {
      res.status(403).send('Yetkisiz')
      return
    }
    if (targetUserName.toLowerCase() === actor.toLowerCase()) {
      res.status(400).send('Kendi kullanıcınızı silemezsiniz')
      return
    }
    if (targetUserName.toLowerCase() === 'hk_admin') {
      res.status(400).send('hk_admin kullanıcısı silinemez')
      return
    }

    const userRow = await pool
      .request()
      .input('UserName', mssql.NVarChar(64), targetUserName)
      .query('SELECT TOP 1 IsAdmin, RoleCode FROM dbo.Users WHERE UserName = @UserName')
    const user = userRow.recordset?.[0] as { IsAdmin?: boolean; RoleCode?: string | null } | undefined
    if (!user) {
      res.status(404).send('Kullanıcı bulunamadı')
      return
    }
    const roleCode = normalizeRoleCode(String(user.RoleCode ?? (user.IsAdmin ? 'ADMIN' : 'SHEF')))
    if (roleCode === 'ADMIN') {
      const adminCountResult = await pool
        .request()
        .query(
          "SELECT COUNT(1) AS Cnt FROM dbo.Users WHERE IsActive = 1 AND (RoleCode = 'ADMIN' OR (RoleCode IS NULL AND IsAdmin = 1))",
        )
      const adminCount = Number((adminCountResult.recordset?.[0] as { Cnt?: unknown } | undefined)?.Cnt ?? 0)
      if (adminCount <= 1) {
        res.status(400).send('Son admin kullanıcı silinemez')
        return
      }
    }

    await pool.request().input('UserName', mssql.NVarChar(64), targetUserName).query(`
DELETE FROM dbo.KullaniciPozisyon WHERE UserName = @UserName;
DELETE FROM dbo.UserScreenPermissions WHERE UserName = @UserName;
DELETE FROM dbo.Users WHERE UserName = @UserName;
`)
    res.json({ ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.post('/api/admin/rebuild-dist2k', async (req, res) => {
  try {
    const pool = await getPool()
    await ensureSchema(pool)
    const ok = await isAdminAuthorized(req, pool)
    if (!ok) {
      res.status(403).send('Yetkisiz')
      return
    }
    res.status(410).json({
      ok: false,
      message: 'Bu endpoint devre disi. Dist2k artik birincil veri kaynagi olarak dogrudan import edilmektedir.',
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

async function isAdminAuthorized(req: express.Request, pool: mssql.ConnectionPool) {
  const secret = String(req.header('x-admin-secret') ?? '')
  if (isAdminSecretValid(secret)) return true
  const actor = String(req.header('x-user') ?? '').trim()
  if (!actor) return false
  return await requireAdminUser(pool, actor)
}

const VERI_SILME_YOLU = '/api/admin/veri'

/** Silme ekranı: günün pozisyonları ve silinirse gidecek kayıt sayıları. */
app.get(VERI_SILME_YOLU, async (req, res) => {
  try {
    const gun = parseQueryDate(req.query.date)
    if (!gun.ok || !gun.date) {
      res.status(400).send(gun.ok ? 'date zorunlu' : gun.error)
      return
    }
    const pool = await getPool()
    await ensureSchema(pool)
    if (!(await isAdminAuthorized(req, pool))) {
      res.status(403).send('Yetkisiz')
      return
    }
    res.json({ ok: true, pozisyonlar: await silinecekler(pool, gun.date) })
  } catch (e) {
    res.status(500).send(e instanceof Error ? e.message : 'Bilinmeyen hata')
  }
})

app.delete(VERI_SILME_YOLU, async (req, res) => {
  try {
    const g = (req.body ?? {}) as Record<string, unknown>
    const metin = (x: unknown) => (typeof x === 'string' ? x.trim() : '')
    const gun = parseQueryDate(g.tarih)
    const tarih = gun.ok ? gun.date : null
    const depo = metin(g.depo)
    let kapsam: SilmeKapsami | null = null
    if (g.tur === 'dosya' && metin(g.dosya)) kapsam = { tur: 'dosya', dosya: metin(g.dosya) }
    // Bütün depoların silinmesi açıkça istenmelidir; depo unutulmuşsa istek reddedilir.
    else if (g.tur === 'gun' && tarih && (depo || g.butunDepolar === true)) kapsam = { tur: 'gun', tarih, depo: g.butunDepolar === true ? null : depo }
    else if (g.tur === 'pozisyon' && tarih && depo && Array.isArray(g.pozisyonlar)) {
      const pozisyonlar = [...new Set(g.pozisyonlar.map(metin))]
      if (pozisyonlar.length > 0 && pozisyonlar.length <= 500 && pozisyonlar.every(Boolean)) kapsam = { tur: 'pozisyon', tarih, depo, pozisyonlar }
    }
    if (!kapsam) {
      res.status(400).send('Neyin silineceği eksik ya da hatalı')
      return
    }
    const pool = await getPool()
    await ensureSchema(pool)
    if (!(await isAdminAuthorized(req, pool))) {
      res.status(403).send('Yetkisiz')
      return
    }
    const r = await veriSil(pool, kapsam)
    if (r.durum !== 'tamam') res.status(409).send(r.mesaj)
    else res.json({ ok: true, silinen: { fatura: r.fatura, tahsilat: r.tahsilat, hesap: r.hesap } })
  } catch (e) {
    res.status(500).send(e instanceof Error ? e.message : 'Bilinmeyen hata')
  }
})

app.get('/api/position-representatives', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }
    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const r = await pool.request().query(
      `
SELECT
  PositionCode,
  RepresentativeName,
  PhoneNumber,
  CariKod,
  CariAd,
  UpdatedBy,
  UpdatedAt
FROM dbo.PositionRepresentativeMap
ORDER BY PositionCode
`,
    )
    const mappings = (r.recordset ?? []).map((row) => ({
      positionCode: String(row.PositionCode ?? ''),
      representativeName: String(row.RepresentativeName ?? ''),
      phoneNumber: String(row.PhoneNumber ?? ''),
      cariKod: row.CariKod ?? undefined,
      cariAd: row.CariAd ?? undefined,
      updatedBy: row.UpdatedBy ?? undefined,
      updatedAt: row.UpdatedAt ? new Date(row.UpdatedAt).toISOString() : undefined,
    }))
    const temsilci = res.locals.temsilci as Temsilci | undefined
    res.json({ ok: true, mappings: mappings.filter((m) => !temsilci || kendisininMi(temsilci, m.positionCode)) })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.post('/api/position-representatives', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }
    const positionCode = String(req.body?.positionCode ?? '').trim()
    const representativeName = String(req.body?.representativeName ?? '').trim()
    const phoneNumber = String(req.body?.phoneNumber ?? '').trim()
    const cariKod =
      String(req.body?.cariKod ?? '')
        .trim()
        .slice(0, 15) || null
    const cariAd = cariKod
      ? String(req.body?.cariAd ?? '')
          .trim()
          .slice(0, 100) || null
      : null
    if (!positionCode || !representativeName || !phoneNumber) {
      res.status(400).send('Eksik alan')
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    await pool
      .request()
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .input('RepresentativeName', mssql.NVarChar(128), representativeName)
      .input('PhoneNumber', mssql.NVarChar(32), phoneNumber)
      .input('CariKod', mssql.NVarChar(15), cariKod)
      .input('CariAd', mssql.NVarChar(100), cariAd)
      .input('UserName', mssql.NVarChar(64), userName)
      .query(
        `
MERGE dbo.PositionRepresentativeMap WITH (HOLDLOCK) AS t
USING (SELECT
  @PositionCode AS PositionCode,
  @RepresentativeName AS RepresentativeName,
  @PhoneNumber AS PhoneNumber,
  @CariKod AS CariKod,
  @CariAd AS CariAd,
  @UserName AS UserName
) AS s
ON t.PositionCode = s.PositionCode
WHEN MATCHED THEN
  UPDATE SET
    RepresentativeName = s.RepresentativeName,
    PhoneNumber = s.PhoneNumber,
    CariKod = s.CariKod,
    CariAd = s.CariAd,
    UpdatedBy = s.UserName,
    UpdatedAt = SYSUTCDATETIME()
WHEN NOT MATCHED THEN
  INSERT (PositionCode, RepresentativeName, PhoneNumber, CariKod, CariAd, UpdatedBy)
  VALUES (s.PositionCode, s.RepresentativeName, s.PhoneNumber, s.CariKod, s.CariAd, s.UserName);
`,
      )

    const readBack = await pool
      .request()
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .query(
        `
SELECT TOP 1 PositionCode, RepresentativeName, PhoneNumber, CariKod, CariAd, UpdatedBy, UpdatedAt
FROM dbo.PositionRepresentativeMap
WHERE PositionCode = @PositionCode
`,
      )
    const row = readBack.recordset?.[0] as
      | {
          PositionCode: string
          RepresentativeName: string
          PhoneNumber: string | null
          CariKod: string | null
          CariAd: string | null
          UpdatedBy: string | null
          UpdatedAt: Date
        }
      | undefined
    if (!row) {
      res.status(500).send('Kayıt okunamadı')
      return
    }
    res.json({
      ok: true,
      mapping: {
        positionCode: String(row.PositionCode ?? ''),
        representativeName: String(row.RepresentativeName ?? ''),
        phoneNumber: String(row.PhoneNumber ?? ''),
        cariKod: row.CariKod ?? undefined,
        cariAd: row.CariAd ?? undefined,
        updatedBy: row.UpdatedBy ?? undefined,
        updatedAt: row.UpdatedAt ? new Date(row.UpdatedAt).toISOString() : undefined,
      },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.delete('/api/position-representatives/:positionCode', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }
    const positionCode = String(req.params.positionCode ?? '').trim()
    if (!positionCode) {
      res.status(400).send('Eksik alan')
      return
    }
    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }
    await pool
      .request()
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .query('DELETE FROM dbo.PositionRepresentativeMap WHERE PositionCode = @PositionCode')
    res.json({ ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

fsSync.mkdirSync(env.importUploadDir, { recursive: true })

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, env.importUploadDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.json'
      const base = path.basename(file.originalname || 'upload', ext)
      const safeBase = sanitizeUploadFileName(base).slice(0, 120)
      cb(null, `${Date.now()}-${crypto.randomUUID()}-${safeBase}${ext}`)
    },
  }),
  limits: { files: 20, fileSize: 300 * 1024 * 1024 },
})

const importJobs = new Map<string, ImportJob>()
let importJobQueue: Promise<void> = Promise.resolve()

function pruneImportJobs() {
  const now = Date.now()
  for (const [jobId, job] of importJobs.entries()) {
    if (job.status === 'queued' || job.status === 'running') continue
    const endTime = job.finishedAt ? new Date(job.finishedAt).getTime() : new Date(job.createdAt).getTime()
    if (Number.isFinite(endTime) && now - endTime > env.importJobTtlMs) {
      importJobs.delete(jobId)
    }
  }
}

function enqueueImportJob(files: QueuedImportFile[], ownerUserName: string) {
  pruneImportJobs()
  const jobId = crypto.randomUUID()
  const job: ImportJob = {
    id: jobId,
    ownerUserName,
    status: 'queued',
    files,
    results: [],
    totalFiles: files.length,
    processedFiles: 0,
    createdAt: new Date().toISOString(),
  }
  importJobs.set(jobId, job)
  importJobQueue = importJobQueue
    .then(async () => {
      const current = importJobs.get(jobId)
      if (!current) return
      current.status = 'running'
      current.startedAt = new Date().toISOString()
      const pool = await getPool()
      await ensureSchema(pool)
      for (const f of current.files) {
        current.currentFileName = f.fileName
        f.status = 'running'
        try {
          const content = await fs.readFile(f.serverFilePath)
          const result = await importFile(pool, f.fileName, content, f.selectedDepot, ownerUserName, (positions) => {
            f.positions = positions
          })
          f.positions = result.positions ?? f.positions
          f.status = 'completed'
          f.errorMessage = undefined
          current.results.push(result)
          current.processedFiles += 1
          await safeDeleteFile(f.serverFilePath)
        } catch (e) {
          await safeDeleteFile(f.serverFilePath)
          f.status = 'failed'
          f.errorMessage = e instanceof Error ? e.message : 'Import sırasında hata oluştu'
          current.status = 'failed'
          current.errorMessage = f.errorMessage
          current.finishedAt = new Date().toISOString()
          current.currentFileName = undefined
          return
        }
      }
      current.status = 'completed'
      current.finishedAt = new Date().toISOString()
      current.currentFileName = undefined
    })
    .catch((e) => {
      const current = importJobs.get(jobId)
      if (!current) return
      current.status = 'failed'
      current.errorMessage = e instanceof Error ? e.message : 'Import kuyruğunda beklenmeyen hata'
      current.finishedAt = new Date().toISOString()
      current.currentFileName = undefined
    })
    .finally(() => {
      pruneImportJobs()
    })
  return job
}

app.post('/api/import', upload.array('files'), async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      await Promise.all(((req.files as Express.Multer.File[] | undefined) ?? []).map((f) => safeDeleteFile(f.path)))
      res.status(401).send('Yetkisiz')
      return
    }
    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      await Promise.all(((req.files as Express.Multer.File[] | undefined) ?? []).map((f) => safeDeleteFile(f.path)))
      res.status(401).send('Yetkisiz')
      return
    }

    const files = (req.files as Express.Multer.File[] | undefined) ?? []
    if (files.length === 0) {
      res.status(400).send('Dosya bulunamadı (files)')
      return
    }

    const depotMapRaw = typeof (req as any).body?.depotMap === 'string' ? String((req as any).body.depotMap) : ''
    let depotMap: Record<string, string> = {}
    if (depotMapRaw.trim()) {
      try {
        const parsed = JSON.parse(depotMapRaw) as Record<string, unknown>
        depotMap = Object.fromEntries(
          Object.entries(parsed ?? {}).map(([k, v]) => [k, typeof v === 'string' ? v : String(v ?? '')]),
        )
      } catch {
        await Promise.all(files.map((f) => safeDeleteFile(f.path)))
        res.status(400).send('Geçersiz depotMap')
        return
      }
    }

    for (const f of files) {
      if (!f.originalname.toLowerCase().endsWith('.json')) {
        await Promise.all(files.map((x) => safeDeleteFile(x.path)))
        res.status(400).send(`${f.originalname}: Sadece .json dosyaları yüklenebilir`)
        return
      }
    }

    const queuedFiles: QueuedImportFile[] = []
    for (const f of files) {
      const content = await fs.readFile(f.path, 'utf8')
      let parsed: RawSalesFile
      try {
        parsed = JSON.parse(content) as RawSalesFile
      } catch {
        await Promise.all(files.map((x) => safeDeleteFile(x.path)))
        res.status(400).send(`${f.originalname}: Geçersiz JSON`)
        return
      }
      if (!parsed || !Array.isArray(parsed.INVOICES)) {
        await Promise.all(files.map((x) => safeDeleteFile(x.path)))
        res.status(400).send(`${f.originalname}: Geçersiz JSON formatı (INVOICES array bekleniyor)`)
        return
      }
      queuedFiles.push({
        fileName: f.originalname,
        serverFilePath: f.path,
        selectedDepot: normalizeDepotCode(depotMap[f.originalname] ?? null),
        status: 'pending',
        positions: buildPositionSkeleton(parsed),
      })
    }

    const job = enqueueImportJob(queuedFiles, userName)
    res.status(202).json({
      ok: true,
      accepted: true,
      jobId: job.id,
      totalFiles: job.totalFiles,
      statusUrl: `/api/import/jobs/${encodeURIComponent(job.id)}`,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.get('/api/import/jobs/:jobId', (req, res) => {
  ;(async () => {
    try {
      const userName = String(req.header('x-user') ?? '').trim()
      if (!userName) {
        res.status(401).send('Yetkisiz')
        return
      }
      const pool = await getPool()
      await ensureSchema(pool)
      const active = await requireActiveUser(pool, userName)
      if (!active.active) {
        res.status(401).send('Yetkisiz')
        return
      }

      pruneImportJobs()
      const jobId = String(req.params.jobId ?? '').trim()
      if (!jobId) {
        res.status(400).send('jobId zorunlu')
        return
      }
      const job = importJobs.get(jobId)
      if (!job) {
        res.status(404).send('Import job bulunamadı')
        return
      }
      if (!active.isAdmin && job.ownerUserName !== userName) {
        res.status(403).send('Bu import job için yetkiniz yok')
        return
      }
      res.json({
        ok: true,
        job: {
          id: job.id,
          status: job.status,
          totalFiles: job.totalFiles,
          processedFiles: job.processedFiles,
          currentFileName: job.currentFileName,
          createdAt: job.createdAt,
          startedAt: job.startedAt,
          finishedAt: job.finishedAt,
          errorMessage: job.errorMessage,
          files: job.files.map((f) => {
            const done = f.positions.reduce((s, x) => s + x.processedInvoices + x.processedCollections, 0)
            const total = f.positions.reduce((s, x) => s + x.totalInvoices + x.totalCollections, 0)
            const progressPercent = total > 0 ? Math.round((done * 100) / total) : 0
            const result = job.results.find((r) => r.fileName === f.fileName)
            return {
              fileName: f.fileName,
              status: f.status,
              errorMessage: f.errorMessage,
              progressPercent,
              positions: f.positions,
              invoiceCount: result?.invoiceCount ?? 0,
              paymentCount: result?.paymentCount ?? 0,
              depotCode: result?.depotCode,
              fileDate: result?.fileDate,
              skipped: result?.skipped ?? false,
              skippedPositions: result?.skippedPositions ?? [],
            }
          }),
        },
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
      res.status(500).send(msg)
    }
  })()
})

app.get('/api/import-files', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }
    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }
    const r = await pool.request().query(`
SELECT
  FileName AS fileName,
  FileDate AS fileDate,
  DepotCode AS depotCode,
  ImportedAt AS importedAt,
  InvoiceCount AS invoiceCount,
  PaymentCount AS paymentCount
FROM dbo.ImportFiles
ORDER BY FileDate DESC, ImportedAt DESC
`)
    const files = (r.recordset ?? []).map((row) => ({
      fileName: String(row.fileName ?? ''),
      fileDate: row.fileDate ? new Date(row.fileDate).toISOString().slice(0, 10) : undefined,
      depotCode: row.depotCode ?? undefined,
      importedAt: row.importedAt ? new Date(row.importedAt).toISOString() : undefined,
      invoiceCount: Number(row.invoiceCount ?? 0),
      paymentCount: Number(row.paymentCount ?? 0),
    }))
    const temsilci = res.locals.temsilci as Temsilci | undefined
    const gunler = temsilci ? await temsilciGunleri(pool, temsilci) : null
    res.json({ ok: true, files: files.filter((f) => !gunler || gunler.has(`${f.fileDate}|${f.depotCode}`)) })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

function parseQueryDate(value: unknown) {
  if (typeof value !== 'string') return { ok: true as const, date: null as Date | null }
  const s = value.trim()
  if (!s) return { ok: true as const, date: null as Date | null }
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return { ok: false as const, error: 'Geçersiz tarih formatı (YYYY-MM-DD bekleniyor)' }
  return { ok: true as const, date: d }
}

app.get('/api/manim/dekont', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }

    const bankName = String(req.query.bankName ?? '').trim()
    const parsedDate = parseQueryDate(req.query.date)
    if (!parsedDate.ok || !parsedDate.date) {
      res.status(400).send(parsedDate.ok ? 'Tarih zorunlu' : parsedDate.error)
      return
    }
    const amount = toNumberFlexible(req.query.amount) ?? 0
    if (!bankName || !Number.isFinite(amount) || amount <= 0) {
      res.status(400).send('bankName, date, amount zorunlu')
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const matchers = manimBankMatchers(bankName)
    if (matchers.length === 0) {
      res.json({ ok: true, match: null, candidates: [] })
      return
    }

    const accounts = hasManimRemoteConfig() ? await manimDepo.hesaplar() : await loadManimAccounts()
    const matchedAccounts = accounts.filter((a) => {
      const lab = normalizeManimMatch(a.label)
      return matchers.some((m) => lab.includes(m))
    })

    if (matchedAccounts.length === 0) {
      res.json({ ok: true, match: null, candidates: [], message: 'Manim hesap bulunamadı' })
      return
    }

    const targetDay = manimIsoDay(parsedDate.date)
    const targets = new Set([targetDay])

    const { startIso, endIso } = manimIstanbulUtcRange(targetDay)

    const scored: Array<
      ManimReceiptCandidate & { dayDiff: number; amountDiff: number; directionPenalty: number; timeScore: number }
    > = []

    for (const r of await manimHareketleri(matchedAccounts, startIso, endIso)) {
      const dt = new Date(r.receiptDate)
      if (Number.isNaN(dt.getTime())) continue
      const day = manimIsoDay(dt)
      if (!targets.has(day)) continue
      const amountDiff = manimAbsDiff(r.amount, amount)
      const dayDiff = 0
      const directionPenalty = (r.direction ?? '').toLowerCase() === 'in' ? 0 : 1
      scored.push({
        ...r,
        dayDiff,
        amountDiff,
        directionPenalty,
        timeScore: dt.getTime(),
      })
    }

    scored.sort((a, b) => {
      if (a.amountDiff !== b.amountDiff) return a.amountDiff - b.amountDiff
      if (a.dayDiff !== b.dayDiff) return a.dayDiff - b.dayDiff
      if (a.directionPenalty !== b.directionPenalty) return a.directionPenalty - b.directionPenalty
      return b.timeScore - a.timeScore
    })

    const top = scored.slice(0, 10)

    const exact =
      top.find((x) => x.amountDiff <= 0.01 && x.dayDiff === 0) ?? top.find((x) => x.amountDiff <= 0.01) ?? null

    const candidates = top.map((x) => ({
      receiptNo: x.receiptNo,
      receiptDate: x.receiptDate,
      amount: x.amount,
      amountDiff: x.amountDiff,
      dayDiff: x.dayDiff,
      direction: x.direction,
      explanation: x.explanation,
      bankAccountId: x.bankAccountId,
      bankAccountLabel: x.bankAccountLabel,
    }))

    res.json({
      ok: true,
      match: exact
        ? {
            receiptNo: exact.receiptNo,
            receiptDate: exact.receiptDate,
            amount: exact.amount,
            amountDiff: exact.amountDiff,
            dayDiff: exact.dayDiff,
            direction: exact.direction,
            explanation: exact.explanation,
            bankAccountId: exact.bankAccountId,
            bankAccountLabel: exact.bankAccountLabel,
          }
        : null,
      candidates,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.get('/api/manim/receipts', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }

    const bankName = String(req.query.bankName ?? '').trim()
    const allBanksRaw = String(req.query.allBanks ?? '')
      .trim()
      .toLowerCase()
    const allBanks = allBanksRaw === '1' || allBanksRaw === 'true'
    const parsedDate = parseQueryDate(req.query.date)
    if (!parsedDate.ok || !parsedDate.date) {
      res.status(400).send(parsedDate.ok ? 'Tarih zorunlu' : parsedDate.error)
      return
    }
    const temsilci = res.locals.temsilci as Temsilci | undefined
    if (!allBanks && !bankName) {
      res.status(400).send('date zorunlu, bankName veya allBanks=1 gönderin')
      return
    }
    const includePreviousDayRaw = String(req.query.includePreviousDay ?? '')
      .trim()
      .toLowerCase()
    const includePreviousDay = includePreviousDayRaw === '1' || includePreviousDayRaw === 'true'
    const parsedFrom = req.query.fromDate ? parseQueryDate(req.query.fromDate) : null
    const onlyPendingIncomingRaw = String(req.query.onlyUntransferredIncoming ?? '')
      .trim()
      .toLowerCase()
    const onlyPendingIncoming = onlyPendingIncomingRaw === '1' || onlyPendingIncomingRaw === 'true'
    const onlyIncomingRaw = String(req.query.onlyIncoming ?? '')
      .trim()
      .toLowerCase()
    const onlyIncoming = onlyPendingIncoming || onlyIncomingRaw === '1' || onlyIncomingRaw === 'true'
    const untilNowRaw = String(req.query.untilNow ?? '')
      .trim()
      .toLowerCase()
    const untilNow = untilNowRaw === '1' || untilNowRaw === 'true'
    const limitRaw = Number(req.query.limit)
    const limitCap = onlyIncoming ? 20000 : 5000
    const limit = Number.isFinite(limitRaw) ? Math.min(limitCap, Math.max(1, Math.trunc(limitRaw))) : 200

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const matchers = allBanks ? [] : manimBankMatchers(bankName)
    if (!allBanks && matchers.length === 0) {
      res.json({ ok: true, receipts: [] })
      return
    }

    const accounts = hasManimRemoteConfig() ? await manimDepo.hesaplar() : await loadManimAccounts()
    const matchedAccounts = allBanks
      ? accounts
      : accounts.filter((a) => {
          const lab = normalizeManimMatch(a.label)
          return matchers.some((m) => lab.includes(m))
        })

    if (matchedAccounts.length === 0) {
      res.json({ ok: true, receipts: [] })
      return
    }

    const targetDay = manimIsoDay(parsedDate.date)
    const targets = new Set([targetDay])
    let startIso: string
    let endIso: string
    if (includePreviousDay) {
      const prev = new Date(parsedDate.date.getTime())
      prev.setUTCDate(prev.getUTCDate() - 1)
      const prevDay = manimIsoDay(prev)
      targets.add(prevDay)
      startIso = manimIstanbulUtcRange(prevDay).startIso
      endIso = manimIstanbulUtcRange(targetDay).endIso
    } else {
      const range = manimIstanbulUtcRange(targetDay)
      startIso = range.startIso
      endIso = range.endIso
    }
    if (parsedFrom && parsedFrom.ok && parsedFrom.date && parsedFrom.date.getTime() < parsedDate.date.getTime()) {
      // Çok günlük aralık (en fazla 31 gün)
      const fromDay = new Date(Math.max(parsedFrom.date.getTime(), parsedDate.date.getTime() - 31 * 86400000))
      for (
        const d = new Date(fromDay.getTime());
        d.getTime() <= parsedDate.date.getTime();
        d.setUTCDate(d.getUTCDate() + 1)
      ) {
        targets.add(manimIsoDay(d))
      }
      startIso = manimIstanbulUtcRange(manimIsoDay(fromDay)).startIso
    }
    const startMs = new Date(startIso).getTime()
    // Bankaya hep gün sonu sorulur, "şu ana kadar" burada süzülür: aralık her istekte değişirse saklanan sonuç kullanılamaz.
    const endMs = untilNow ? Math.min(new Date(endIso).getTime(), Date.now()) : new Date(endIso).getTime()

    const dedupe = new Map<string, ManimReceiptCandidate & { timeScore: number }>()

    for (const r of await manimHareketleri(matchedAccounts, startIso, endIso)) {
      const dt = new Date(r.receiptDate)
      if (Number.isNaN(dt.getTime())) continue
      const ts = dt.getTime()
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && (ts < startMs || ts > endMs)) continue
      const day = manimIsoDay(dt)
      if (!targets.has(day)) continue
      if (onlyIncoming) {
        const dir = String(r.direction ?? '')
          .trim()
          .toLocaleLowerCase('tr-TR')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
        if (['out', 'outgoing', 'cikis', 'giden', 'withdraw', 'debit', 'borc'].includes(dir)) continue
      }
      if (onlyPendingIncoming) {
        const st = String((r as any).receiptStatusCode ?? '')
          .trim()
          .toUpperCase()
        if (st === 'AKTARILDI' || st.includes('TRANSFER')) continue
      }
      const row: ManimReceiptCandidate & { timeScore: number } = {
        ...r,
        timeScore: ts,
      }
      const key = `${row.bankAccountId ?? ''}|${row.receiptNo}|${row.receiptDate}|${row.amount}`
      if (!dedupe.has(key)) dedupe.set(key, row)
    }

    // Temsilci, şirketin banka hareketlerinden yalnızca kendi adına olanları görür.
    const adlar = temsilci ? await temsilciAdlari(pool, temsilci) : null
    const list = [...dedupe.values()].filter((x) => !adlar || adlar.some((ad) => adGeciyor(`${x.explanation ?? ''} ${x.correspondentLabel ?? ''} ${x.correspondentCode ?? ''}`, ad)))
    list.sort((a, b) => b.timeScore - a.timeScore)

    res.json({
      ok: true,
      receipts: list.slice(0, limit).map((x) => ({
        receiptNo: x.receiptNo,
        receiptDate: x.receiptDate,
        amount: x.amount,
        direction: x.direction,
        explanation: x.explanation,
        correspondentCode: x.correspondentCode,
        correspondentLabel: x.correspondentLabel,
        bankAccountId: x.bankAccountId,
        bankAccountLabel: x.bankAccountLabel,
        receiptStatusCode: (x as any).receiptStatusCode,
      })),
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

async function fetchCariVadesiGelmisBakiyeleri(args: { asOfDateYmd: string; cariCodes: string[] }) {
  const pool = await getCariPool()
  const colsRes = await pool
    .request()
    .input('TableName', mssql.NVarChar(128), 'TBLCAHAR')
    .query(`SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = @TableName`)
  const colsUpper = new Set<string>(
    (colsRes.recordset ?? [])
      .map((r) =>
        String((r as any).COLUMN_NAME ?? '')
          .trim()
          .toUpperCase(),
      )
      .filter(Boolean),
  )

  const codeCol = pickColumnName(colsUpper, [
    'CARKOD',
    'CARIKOD',
    'CARI_KOD',
    'CARI_KODU',
    'CHKODU',
    'CH_KODU',
    'CARI_CODE',
    'CUST_CODE',
  ])
  const dateCol = pickColumnName(colsUpper, [
    'TARIH',
    'TAR',
    'ISLEM_TARIHI',
    'ISLEMTARIHI',
    'TARIHSAAT',
    'TARIH_SAAT',
    'DATE_',
    'TRH',
  ])
  if (!codeCol || !dateCol) {
    throw new Error('TBLCAHAR kolonları tespit edilemedi (cari kodu / tarih)')
  }

  const values = args.cariCodes
    .map((x) => String(x ?? '').trim())
    .filter((x) => !!x)
    .slice(0, 800)
  if (values.length === 0) return new Map<string, number>()

  const dueBalanceCol = pickColumnName(colsUpper, [
    'VADESIGELMIS',
    'VADESI_GELMIS',
    'VADESIGECMIS',
    'VADESI_GECMIS',
    'VADEGECMIS',
    'VADE_GECMIS',
    'VADESIGELMISBORC',
    'VADESI_GELMIS_BORC',
    'VADESIGECMISBORC',
    'VADESI_GECMIS_BORC',
    'VADESIGELMISBAKIYE',
    'VADESI_GELMIS_BAKIYE',
    'VADESIGECMISBAKIYE',
    'VADESI_GECMIS_BAKIYE',
    'GECIKMISBORC',
    'GECIKMIS_BORC',
    'GECIKMISBAKIYE',
    'GECIKMIS_BAKIYE',
    'VGELMIS',
    'VGELMISBAKIYE',
  ])

  const dueDateCol = pickColumnName(colsUpper, ['VADETARIHI', 'VADE_TARIHI', 'VADETRH', 'VADE_TRH', 'VADE', 'VAD'])
  const borcCol = pickColumnName(colsUpper, [
    'BORC',
    'BORC_TUTAR',
    'BORC_TUTARI',
    'BORCTUTAR',
    'BORCTUTARI',
    'BORCTUT',
    'BORC_TUT',
    'DEBIT',
    'DB',
  ])
  const alacakCol = pickColumnName(colsUpper, [
    'ALACAK',
    'ALACAK_TUTAR',
    'ALACAK_TUTARI',
    'ALACAKTUTAR',
    'ALACAKTUTARI',
    'ALACAKTUT',
    'ALACAK_TUT',
    'CREDIT',
    'CR',
  ])

  const req = pool.request()
  req.input('AsOf', mssql.Date, args.asOfDateYmd)
  const inParams: string[] = []
  values.forEach((v, idx) => {
    const name = `cnd${idx}`
    inParams.push(`@${name}`)
    req.input(name, mssql.NVarChar(64), v)
  })

  let query: string
  if (dueBalanceCol) {
    query = `
;WITH base AS (
  SELECT
    CAST(${codeCol} AS NVARCHAR(64)) AS CariCode,
    CAST(${dueBalanceCol} AS DECIMAL(18, 2)) AS Balance,
    ROW_NUMBER() OVER (PARTITION BY ${codeCol} ORDER BY ${dateCol} DESC) AS rn
  FROM dbo.TBLCAHAR WITH (NOLOCK)
  WHERE ${dateCol} <= @AsOf
    AND ${codeCol} IN (${inParams.join(', ')})
)
SELECT CariCode AS code, Balance AS balance
FROM base
WHERE rn = 1
`
  } else if (dueDateCol && borcCol && alacakCol) {
    query = `
SELECT
  CAST(${codeCol} AS NVARCHAR(64)) AS code,
  CAST(
    CASE
      WHEN SUM(COALESCE(${borcCol}, 0) - COALESCE(${alacakCol}, 0)) > 0 THEN SUM(COALESCE(${borcCol}, 0) - COALESCE(${alacakCol}, 0))
      ELSE 0
    END
  AS DECIMAL(18, 2)) AS balance
FROM dbo.TBLCAHAR WITH (NOLOCK)
WHERE ${dateCol} <= @AsOf
  AND ${codeCol} IN (${inParams.join(', ')})
  AND ${dueDateCol} IS NOT NULL
  AND ${dueDateCol} <= @AsOf
GROUP BY ${codeCol}
`
  } else {
    return await fetchCariBorcBakiyeleri(args)
  }

  const r = await req.query(query)
  const map = new Map<string, number>()
  for (const row of (r.recordset ?? []) as Array<{ code?: unknown; balance?: unknown }>) {
    const code = String(row.code ?? '').trim()
    if (!code) continue
    const bal = Number(row.balance ?? 0) || 0
    map.set(code, bal)
  }
  return map
}

async function fetchCariVadesiGelmemisBakiyeleri(args: { asOfDateYmd: string; cariCodes: string[] }) {
  const pool = await getCariPool()
  const colsRes = await pool
    .request()
    .input('TableName', mssql.NVarChar(128), 'TBLCAHAR')
    .query(`SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = @TableName`)
  const colsUpper = new Set<string>(
    (colsRes.recordset ?? [])
      .map((r) =>
        String((r as any).COLUMN_NAME ?? '')
          .trim()
          .toUpperCase(),
      )
      .filter(Boolean),
  )

  const codeCol = pickColumnName(colsUpper, [
    'CARKOD',
    'CARIKOD',
    'CARI_KOD',
    'CARI_KODU',
    'CHKODU',
    'CH_KODU',
    'CARI_CODE',
    'CUST_CODE',
  ])
  const dateCol = pickColumnName(colsUpper, [
    'TARIH',
    'TAR',
    'ISLEM_TARIHI',
    'ISLEMTARIHI',
    'TARIHSAAT',
    'TARIH_SAAT',
    'DATE_',
    'TRH',
  ])
  if (!codeCol || !dateCol) {
    throw new Error('TBLCAHAR kolonları tespit edilemedi (cari kodu / tarih)')
  }

  const values = args.cariCodes
    .map((x) => String(x ?? '').trim())
    .filter((x) => !!x)
    .slice(0, 800)
  if (values.length === 0) return new Map<string, number>()

  const notDueBalanceCol = pickColumnName(colsUpper, [
    'VADESIGELMEMIS',
    'VADESI_GELMEMIS',
    'VADESIGELMEMISBORC',
    'VADESI_GELMEMIS_BORC',
    'VADESIGELMEMISBAKIYE',
    'VADESI_GELMEMIS_BAKIYE',
    'VADESIZBORC',
    'VADESIZ_BORC',
    'VGELMEMIS',
    'VGELMEMISBAKIYE',
    'VADESIGELMEMIS_TUTAR',
    'VADESI_GELMEMIS_TUTAR',
  ])

  const dueDateCol = pickColumnName(colsUpper, ['VADETARIHI', 'VADE_TARIHI', 'VADETRH', 'VADE_TRH', 'VADE', 'VAD'])
  const borcCol = pickColumnName(colsUpper, [
    'BORC',
    'BORC_TUTAR',
    'BORC_TUTARI',
    'BORCTUTAR',
    'BORCTUTARI',
    'BORCTUT',
    'BORC_TUT',
    'DEBIT',
    'DB',
  ])
  const alacakCol = pickColumnName(colsUpper, [
    'ALACAK',
    'ALACAK_TUTAR',
    'ALACAK_TUTARI',
    'ALACAKTUTAR',
    'ALACAKTUTARI',
    'ALACAKTUT',
    'ALACAK_TUT',
    'CREDIT',
    'CR',
  ])

  const req = pool.request()
  req.input('AsOf', mssql.Date, args.asOfDateYmd)
  const inParams: string[] = []
  values.forEach((v, idx) => {
    const name = `cnnd${idx}`
    inParams.push(`@${name}`)
    req.input(name, mssql.NVarChar(64), v)
  })

  let query: string
  if (notDueBalanceCol) {
    query = `
;WITH base AS (
  SELECT
    CAST(${codeCol} AS NVARCHAR(64)) AS CariCode,
    CAST(${notDueBalanceCol} AS DECIMAL(18, 2)) AS Balance,
    ROW_NUMBER() OVER (PARTITION BY ${codeCol} ORDER BY ${dateCol} DESC) AS rn
  FROM dbo.TBLCAHAR WITH (NOLOCK)
  WHERE ${dateCol} <= @AsOf
    AND ${codeCol} IN (${inParams.join(', ')})
)
SELECT CariCode AS code, Balance AS balance
FROM base
WHERE rn = 1
`
  } else if (dueDateCol && borcCol && alacakCol) {
    query = `
SELECT
  CAST(${codeCol} AS NVARCHAR(64)) AS code,
  CAST(
    CASE
      WHEN SUM(COALESCE(${borcCol}, 0) - COALESCE(${alacakCol}, 0)) > 0 THEN SUM(COALESCE(${borcCol}, 0) - COALESCE(${alacakCol}, 0))
      ELSE 0
    END
  AS DECIMAL(18, 2)) AS balance
FROM dbo.TBLCAHAR WITH (NOLOCK)
WHERE ${dateCol} <= @AsOf
  AND ${codeCol} IN (${inParams.join(', ')})
  AND ${dueDateCol} IS NOT NULL
  AND ${dueDateCol} > @AsOf
GROUP BY ${codeCol}
`
  } else {
    return await fetchCariBorcBakiyeleri(args)
  }

  const r = await req.query(query)
  const map = new Map<string, number>()
  for (const row of (r.recordset ?? []) as Array<{ code?: unknown; balance?: unknown }>) {
    const code = String(row.code ?? '').trim()
    if (!code) continue
    const bal = Number(row.balance ?? 0) || 0
    map.set(code, bal)
  }
  return map
}

async function fetchCariGunAlacakToplamlari(args: { dayYmd: string; cariCodes: string[] }) {
  const pool = await getCariPool()
  const colsRes = await pool
    .request()
    .input('TableName', mssql.NVarChar(128), 'TBLCAHAR')
    .query(`SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = @TableName`)
  const colsUpper = new Set<string>(
    (colsRes.recordset ?? [])
      .map((r) =>
        String((r as any).COLUMN_NAME ?? '')
          .trim()
          .toUpperCase(),
      )
      .filter(Boolean),
  )

  const codeCol = pickColumnName(colsUpper, [
    'CARKOD',
    'CARIKOD',
    'CARI_KOD',
    'CARI_KODU',
    'CHKODU',
    'CH_KODU',
    'CARI_CODE',
    'CUST_CODE',
  ])
  const dateCol = pickColumnName(colsUpper, [
    'TARIH',
    'TAR',
    'ISLEM_TARIHI',
    'ISLEMTARIHI',
    'TARIHSAAT',
    'TARIH_SAAT',
    'DATE_',
    'TRH',
  ])
  const alacakCol = pickColumnName(colsUpper, ['ALACAK', 'ALACAK_TUTAR', 'ALACAK_TUTARI', 'CREDIT', 'CR'])
  if (!codeCol || !dateCol || !alacakCol) return new Map<string, number>()

  const values = args.cariCodes
    .map((x) => String(x ?? '').trim())
    .filter((x) => !!x)
    .slice(0, 800)
  if (values.length === 0) return new Map<string, number>()

  const req = pool.request()
  req.input('Day', mssql.Date, args.dayYmd)
  const inParams: string[] = []
  values.forEach((v, idx) => {
    const name = `cdc${idx}`
    inParams.push(`@${name}`)
    req.input(name, mssql.NVarChar(64), v)
  })

  const r = await req.query(`
SELECT
  CAST(${codeCol} AS NVARCHAR(64)) AS code,
  CAST(SUM(COALESCE(${alacakCol}, 0)) AS DECIMAL(18, 2)) AS total
FROM dbo.TBLCAHAR WITH (NOLOCK)
WHERE ${dateCol} >= @Day
  AND ${dateCol} < DATEADD(DAY, 1, @Day)
  AND ${codeCol} IN (${inParams.join(', ')})
GROUP BY ${codeCol}
`)

  const map = new Map<string, number>()
  for (const row of (r.recordset ?? []) as Array<{ code?: unknown; total?: unknown }>) {
    const code = String(row.code ?? '').trim()
    if (!code) continue
    const total = Number(row.total ?? 0) || 0
    if (total !== 0) map.set(code, total)
  }
  return map
}

async function fetchCariAlacakPencereToplamlari(args: { startYmd: string; endYmd: string; cariCodes: string[] }) {
  const pool = await getCariPool()
  const colsRes = await pool
    .request()
    .input('TableName', mssql.NVarChar(128), 'TBLCAHAR')
    .query(`SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = @TableName`)
  const colsUpper = new Set<string>(
    (colsRes.recordset ?? [])
      .map((r) =>
        String((r as any).COLUMN_NAME ?? '')
          .trim()
          .toUpperCase(),
      )
      .filter(Boolean),
  )

  const codeCol = pickColumnName(colsUpper, [
    'CARKOD',
    'CARIKOD',
    'CARI_KOD',
    'CARI_KODU',
    'CHKODU',
    'CH_KODU',
    'CARI_CODE',
    'CUST_CODE',
  ])
  const dateCol = pickColumnName(colsUpper, [
    'TARIH',
    'TAR',
    'ISLEM_TARIHI',
    'ISLEMTARIHI',
    'TARIHSAAT',
    'TARIH_SAAT',
    'DATE_',
    'TRH',
  ])
  const alacakCol = pickColumnName(colsUpper, ['ALACAK', 'ALACAK_TUTAR', 'ALACAK_TUTARI', 'CREDIT', 'CR'])
  if (!codeCol || !dateCol || !alacakCol) return new Map<string, number>()

  const values = args.cariCodes
    .map((x) => String(x ?? '').trim())
    .filter((x) => !!x)
    .slice(0, 800)
  if (values.length === 0) return new Map<string, number>()

  const req = pool.request()
  req.input('Start', mssql.Date, args.startYmd)
  req.input('End', mssql.Date, args.endYmd)
  const inParams: string[] = []
  values.forEach((v, idx) => {
    const name = `ccw${idx}`
    inParams.push(`@${name}`)
    req.input(name, mssql.NVarChar(64), v)
  })

  const r = await req.query(`
SELECT
  CAST(${codeCol} AS NVARCHAR(64)) AS code,
  CAST(SUM(COALESCE(${alacakCol}, 0)) AS DECIMAL(18, 2)) AS total
FROM dbo.TBLCAHAR WITH (NOLOCK)
WHERE ${dateCol} >= @Start
  AND ${dateCol} < DATEADD(DAY, 1, @End)
  AND ${codeCol} IN (${inParams.join(', ')})
GROUP BY ${codeCol}
`)

  const map = new Map<string, number>()
  for (const row of (r.recordset ?? []) as Array<{ code?: unknown; total?: unknown }>) {
    const code = String(row.code ?? '').trim()
    if (!code) continue
    const total = Number(row.total ?? 0) || 0
    if (total !== 0) map.set(code, total)
  }
  return map
}

async function fetchIsmsBakiyeleri(args: { customerCodes: string[]; asOfDateYmd?: string | null }) {
  const pool = await getIsmsPool()
  const schemaName = String(env.ismsSqlSchema ?? '').trim() || 'dbo'
  const tableName = String(env.ismsSqlTable ?? '').trim() || 'Cari$'

  const colsRes = await pool
    .request()
    .input('SchemaName', mssql.NVarChar(128), schemaName)
    .input('TableName', mssql.NVarChar(128), tableName)
    .query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @SchemaName AND TABLE_NAME = @TableName`,
    )
  const colsUpper = new Set<string>(
    (colsRes.recordset ?? [])
      .map((r) =>
        String((r as any).COLUMN_NAME ?? '')
          .trim()
          .toUpperCase(),
      )
      .filter(Boolean),
  )

  const codeCol = pickColumnName(colsUpper, [
    'CustomerCode',
    'CUSTOMERCODE',
    'CARKOD',
    'CARIKOD',
    'CARI_KOD',
    'CARI_KODU',
  ])
  const outstandingCol = pickColumnName(colsUpper, [
    'InvoiceOutStandingAmountDocCur',
    'INVOICEOUTSTANDINGAMOUNTDOCCUR',
    'OUTSTANDING',
    'KALAN',
    'KALAN_TUTAR',
  ])
  const dateCol = pickColumnName(colsUpper, [
    'TARIH',
    'TAR',
    'ISLEM_TARIHI',
    'ISLEMTARIHI',
    'TARIHSAAT',
    'TARIH_SAAT',
    'DATE_',
    'TRH',
    'INVOICEDATE',
    'INVOICE_DATE',
    'FATURATARIHI',
    'FATURA_TARIHI',
  ])
  if (!codeCol || !outstandingCol) return new Map<string, number>()
  if (!dateCol) throw new Error('ISMS tablosunda tarih kolonu bulunamadı (Tarih)')

  const values = args.customerCodes
    .map((x) => String(x ?? '').trim())
    .filter((x) => !!x)
    .slice(0, 800)
  if (values.length === 0) return new Map<string, number>()

  const req = pool.request()
  const inParams: string[] = []
  values.forEach((v, idx) => {
    const name = `ic${idx}`
    inParams.push(`@${name}`)
    req.input(name, mssql.NVarChar(64), v)
  })

  const asOf = String(args.asOfDateYmd ?? '').trim()
  if (asOf) req.input('AsOf', mssql.Date, asOf)

  const r = await req.query(
    asOf
      ? `
SELECT
  CAST([${codeCol}] AS NVARCHAR(64)) AS code,
  CAST(SUM(COALESCE([${outstandingCol}], 0)) AS DECIMAL(18, 2)) AS total
FROM [${schemaName}].[${tableName}] WITH (NOLOCK)
WHERE [${codeCol}] IN (${inParams.join(', ')})
  AND CAST([${dateCol}] AS DATE) = @AsOf
GROUP BY [${codeCol}]
`
      : `
WITH latestDay AS (
  SELECT
    CAST([${codeCol}] AS NVARCHAR(64)) AS code,
    MAX(CAST([${dateCol}] AS DATE)) AS maxDay
  FROM [${schemaName}].[${tableName}] WITH (NOLOCK)
  WHERE [${codeCol}] IN (${inParams.join(', ')})
  GROUP BY [${codeCol}]
)
SELECT
  l.code,
  CAST(SUM(COALESCE(t.[${outstandingCol}], 0)) AS DECIMAL(18, 2)) AS total
FROM [${schemaName}].[${tableName}] t WITH (NOLOCK)
JOIN latestDay l
  ON CAST(t.[${codeCol}] AS NVARCHAR(64)) = l.code
 AND CAST(t.[${dateCol}] AS DATE) = l.maxDay
GROUP BY l.code
`,
  )

  const map = new Map<string, number>()
  for (const row of (r.recordset ?? []) as Array<{ code?: unknown; total?: unknown }>) {
    const code = String(row.code ?? '').trim()
    if (!code) continue
    const total = Number(row.total ?? 0) || 0
    map.set(code, total)
  }
  return map
}

// ---------------------------------------------------------------------------
// Bayi anlık bakiyesi (Netsis + Netsis'e henüz işlenmemiş hareketler)
// ---------------------------------------------------------------------------

/** Satış dosyasındaki 16 haneli e-fatura no -> Netsis BELGE_NO (yıldan sonraki ilk sıfır atılır). */
function netsisBelgeNoFromLegal(legalNumber: string) {
  const s = String(legalNumber ?? '')
    .trim()
    .toUpperCase()
  return s.length === 16 ? s.slice(0, 7) + s.slice(8) : s
}

function collectionKeyOf(cari: string, day: string, amount: number) {
  return `${String(cari ?? '')
    .trim()
    .toUpperCase()}|${String(day ?? '').slice(0, 10)}|${(Number(amount) || 0).toFixed(2)}`
}

app.post('/api/bayi-live-balances', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    const pool = await getPool()
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const codes = Array.from(
      new Set(
        (Array.isArray(req.body?.codes) ? (req.body.codes as unknown[]) : [])
          .map((x) => String(x ?? '').trim())
          .filter((x) => !!x && x !== '-'),
      ),
    ).slice(0, 800)
    const invoices = (Array.isArray(req.body?.invoices) ? (req.body.invoices as any[]) : [])
      .map((x) => ({
        key: String(x?.key ?? ''),
        cari: String(x?.cari ?? '')
          .trim()
          .toUpperCase(),
        belge: netsisBelgeNoFromLegal(String(x?.legalNumber ?? '')),
      }))
      .filter((x) => x.key && x.cari && x.belge)
      .slice(0, 5000)
    const collections = (Array.isArray(req.body?.collections) ? (req.body.collections as any[]) : [])
      .map((x) => ({
        key: String(x?.key ?? ''),
        cari: String(x?.cari ?? '')
          .trim()
          .toUpperCase(),
        amount: Number(x?.amount) || 0,
        day: String(x?.day ?? '').slice(0, 10),
        // Netsis'e gecikmeli işlenebilen kalemler (ör. banka havalesi) için kaç gün sonrası da kabul edilsin
        maxLagDays: Math.min(10, Math.max(0, Math.trunc(Number(x?.maxLagDays) || 0))),
        // Manim'de şu an "aktarıldı" görünen havale: gün sonu modunda yalnızca Netsis'e o günden SONRA
        // işlendiği görülürse o gün bekliyor sayılır.
        transferred: Boolean(x?.transferred),
      }))
      .filter((x) => x.key && /^\d{4}-\d{2}-\d{2}$/.test(x.day))
      .slice(0, 5000)

    const depot = String(req.body?.depot ?? '').trim()
    // Gün sonu modu: verilirse Netsis o günün sonundaki haliyle (TARIH <= asOfDate) değerlendirilir.
    const asOfRaw = String(req.body?.asOfDate ?? '').trim()
    const asOfDate = /^\d{4}-\d{2}-\d{2}$/.test(asOfRaw) ? asOfRaw : ''
    const asOfSql = asOfDate ? ' AND TARIH < DATEADD(day, 1, @AsOf)' : ''
    const bindAsOf = (r: mssql.Request) => {
      if (asOfDate) r.input('AsOf', mssql.Date, asOfDate)
      return r
    }

    if (codes.length === 0) {
      res.json({
        ok: true,
        asOf: new Date().toISOString(),
        balances: [],
        postedInvoiceKeys: [],
        postedCollectionKeys: [],
        groups: [],
      })
      return
    }

    // Hareketleri aranacak en erken gün: bekleyen kalemlerin en eskisinden 3 gün önce.
    const days = collections.map((c) => c.day).sort()
    const earliest = days[0] ?? new Date().toISOString().slice(0, 10)
    const from = new Date(`${earliest}T00:00:00Z`)
    from.setUTCDate(from.getUTCDate() - 3)
    const lookbackFrom = invoices.length > 0 ? new Date(Math.min(from.getTime(), Date.now() - 14 * 86400000)) : from

    const cariPool = await getCariPool()
    const balances = new Map<string, number>()
    const belgeSet = new Set<string>()
    const alacakCounts = new Map<string, number>()
    const alacakAfterCounts = new Map<string, number>()

    for (const part of chunk(codes, 500)) {
      const r1 = bindAsOf(cariPool.request())
      const names = part.map((c, i) => {
        r1.input(`c${i}`, mssql.NVarChar(64), c)
        return `@c${i}`
      })
      const bal = await r1.query(`
SELECT CAST(CARI_KOD AS NVARCHAR(64)) AS code,
       CAST(SUM(ISNULL(BORC, 0)) - SUM(ISNULL(ALACAK, 0)) AS DECIMAL(18, 2)) AS balance
FROM dbo.TBLCAHAR WITH (NOLOCK)
WHERE CARI_KOD IN (${names.join(', ')})${asOfSql}
GROUP BY CARI_KOD`)
      for (const row of (bal.recordset ?? []) as Array<{ code: string; balance: number }>) {
        balances.set(String(row.code).trim().toUpperCase(), Number(row.balance) || 0)
      }

      const r2 = bindAsOf(cariPool.request())
      r2.input('From', mssql.Date, lookbackFrom)
      part.forEach((c, i) => r2.input(`c${i}`, mssql.NVarChar(64), c))
      const mov = await r2.query(`
SELECT CAST(CARI_KOD AS NVARCHAR(64)) AS code,
       CAST(BELGE_NO AS NVARCHAR(64)) AS belge,
       CONVERT(char(10), TARIH, 23) AS day,
       CAST(ISNULL(ALACAK, 0) AS DECIMAL(18, 2)) AS alacak
FROM dbo.TBLCAHAR WITH (NOLOCK)
WHERE TARIH >= @From${asOfSql}
  AND CARI_KOD IN (${names.join(', ')})`)
      for (const row of (mov.recordset ?? []) as Array<{
        code: string
        belge: string | null
        day: string
        alacak: number
      }>) {
        const code = String(row.code).trim().toUpperCase()
        const belge = String(row.belge ?? '')
          .trim()
          .toUpperCase()
        if (belge) belgeSet.add(`${code}|${belge}`)
        if ((Number(row.alacak) || 0) > 0) {
          const k = collectionKeyOf(code, row.day, Number(row.alacak))
          alacakCounts.set(k, (alacakCounts.get(k) ?? 0) + 1)
        }
      }

      if (asOfDate && collections.some((c) => c.transferred)) {
        const r3 = bindAsOf(cariPool.request())
        part.forEach((c, i) => r3.input(`c${i}`, mssql.NVarChar(64), c))
        const after = await r3.query(`
SELECT CAST(CARI_KOD AS NVARCHAR(64)) AS code, CONVERT(char(10), TARIH, 23) AS day, CAST(ALACAK AS DECIMAL(18, 2)) AS alacak
FROM dbo.TBLCAHAR WITH (NOLOCK)
WHERE TARIH >= DATEADD(day, 1, @AsOf) AND ALACAK > 0
  AND CARI_KOD IN (${names.join(', ')})`)
        for (const row of (after.recordset ?? []) as Array<{ code: string; day: string; alacak: number }>) {
          const k = collectionKeyOf(String(row.code).trim().toUpperCase(), row.day, Number(row.alacak))
          alacakAfterCounts.set(k, (alacakAfterCounts.get(k) ?? 0) + 1)
        }
      }
    }

    // --- Grup (aynı depoda aynı vergi numarası) ---------------------------------
    const groups: Array<{
      vkn: string
      members: Array<{ code: string; balance: number; debtItems: Array<{ day: string; amount: number }> }>
    }> = []
    if (depot) {
      const vknByCode = new Map<string, string>()
      for (const part of chunk(codes, 500)) {
        const r = cariPool.request()
        const names = part.map((c, i) => {
          r.input(`c${i}`, mssql.NVarChar(64), c)
          return `@c${i}`
        })
        const rows = await r.query(`
SELECT CAST(CARI_KOD AS NVARCHAR(64)) AS code, LTRIM(RTRIM(CAST(VERGI_NUMARASI AS NVARCHAR(32)))) AS vkn
FROM dbo.TBLCASABIT WITH (NOLOCK)
WHERE CARI_KOD IN (${names.join(', ')}) AND ISNULL(LTRIM(RTRIM(VERGI_NUMARASI)), '') <> ''`)
        for (const row of (rows.recordset ?? []) as Array<{ code: string; vkn: string }>)
          vknByCode.set(String(row.code).trim().toUpperCase(), String(row.vkn).trim())
      }
      const vkns = Array.from(new Set(vknByCode.values())).slice(0, 300)
      if (vkns.length > 0) {
        // Aynı vergi numaralı tüm Netsis carileri
        const candidates = new Map<string, string>()
        for (const part of chunk(vkns, 500)) {
          const r = cariPool.request()
          const names = part.map((v, i) => {
            r.input(`v${i}`, mssql.NVarChar(32), v)
            return `@v${i}`
          })
          const rows = await r.query(`
SELECT CAST(CARI_KOD AS NVARCHAR(64)) AS code, LTRIM(RTRIM(CAST(VERGI_NUMARASI AS NVARCHAR(32)))) AS vkn
FROM dbo.TBLCASABIT WITH (NOLOCK)
WHERE VERGI_NUMARASI IN (${names.join(', ')})`)
          for (const row of (rows.recordset ?? []) as Array<{ code: string; vkn: string }>)
            candidates.set(String(row.code).trim().toUpperCase(), String(row.vkn).trim())
        }
        // Yalnızca bu depoda işlem görmüş cariler (başka depodaki aynı VKN'li cariler gruba girmez)
        const inDepot = new Set<string>(vknByCode.keys())
        const candList = Array.from(candidates.keys()).filter((c) => !inDepot.has(c))
        for (const part of chunk(candList, 500)) {
          if (part.length === 0) continue
          const r = pool.request()
          r.input('Depot', mssql.NVarChar(32), depot)
          const names = part.map((c, i) => {
            r.input(`c${i}`, mssql.NVarChar(64), c)
            return `@c${i}`
          })
          const rows = await r.query(`
SELECT DISTINCT customer_code AS code FROM dist2k.FACT_INVOICE WHERE source_depot_code = @Depot AND customer_code IN (${names.join(', ')})
UNION
SELECT DISTINCT customer_code FROM dist2k.FACT_COLLECTION WHERE source_depot_code = @Depot AND customer_code IN (${names.join(', ')})`)
          for (const row of (rows.recordset ?? []) as Array<{ code: string }>)
            inDepot.add(String(row.code).trim().toUpperCase())
        }
        const membersByVkn = new Map<string, string[]>()
        for (const [code, vkn] of candidates.entries()) {
          if (!inDepot.has(code)) continue
          const list = membersByVkn.get(vkn) ?? []
          list.push(code)
          membersByVkn.set(vkn, list)
        }
        const multi = Array.from(membersByVkn.entries()).filter(([, list]) => list.length > 1)
        const allMembers = Array.from(new Set(multi.flatMap(([, list]) => list)))
        // Gruptaki carilerin bakiyeleri ve son 400 günlük borç kalemleri (day = vade tarihi)
        const memberBalance = new Map<string, number>()
        const memberDebts = new Map<string, Array<{ day: string; amount: number }>>()
        for (const part of chunk(allMembers, 500)) {
          if (part.length === 0) continue
          const r = bindAsOf(cariPool.request())
          const names = part.map((c, i) => {
            r.input(`c${i}`, mssql.NVarChar(64), c)
            return `@c${i}`
          })
          const bal = await r.query(`
SELECT CAST(CARI_KOD AS NVARCHAR(64)) AS code, CAST(SUM(ISNULL(BORC, 0)) - SUM(ISNULL(ALACAK, 0)) AS DECIMAL(18, 2)) AS balance
FROM dbo.TBLCAHAR WITH (NOLOCK) WHERE CARI_KOD IN (${names.join(', ')})${asOfSql} GROUP BY CARI_KOD`)
          for (const row of (bal.recordset ?? []) as Array<{ code: string; balance: number }>)
            memberBalance.set(String(row.code).trim().toUpperCase(), Number(row.balance) || 0)
          const r2 = bindAsOf(cariPool.request())
          part.forEach((c, i) => r2.input(`c${i}`, mssql.NVarChar(64), c))
          const debts = await r2.query(`
SELECT CAST(CARI_KOD AS NVARCHAR(64)) AS code, CONVERT(char(10), ISNULL(VADE_TARIHI, TARIH), 23) AS day, CAST(BORC AS DECIMAL(18, 2)) AS amount
FROM dbo.TBLCAHAR WITH (NOLOCK)
WHERE CARI_KOD IN (${names.join(', ')}) AND BORC > 0 AND TARIH >= DATEADD(day, -400, CAST(GETDATE() AS date))${asOfSql}`)
          for (const row of (debts.recordset ?? []) as Array<{ code: string; day: string; amount: number }>) {
            const k = String(row.code).trim().toUpperCase()
            const list = memberDebts.get(k) ?? []
            list.push({ day: row.day, amount: Number(row.amount) || 0 })
            memberDebts.set(k, list)
          }
        }
        for (const [vkn, list] of multi) {
          groups.push({
            vkn,
            members: list
              .sort()
              .map((code) => ({ code, balance: memberBalance.get(code) ?? 0, debtItems: memberDebts.get(code) ?? [] })),
          })
        }
      }
    }

    const postedInvoiceKeys = invoices.filter((x) => belgeSet.has(`${x.cari}|${x.belge}`)).map((x) => x.key)
    // Aynı gün aynı tutarda birden çok tahsilat olabilir: her Netsis alacak satırı en fazla bir tahsilatı karşılar.
    const postedCollectionKeys: string[] = []
    const lateCollectionKeys: string[] = []
    const consume = (counts: Map<string, number>, c: (typeof collections)[number], maxLag: number) => {
      for (let lag = 0; lag <= maxLag; lag++) {
        const d = new Date(`${c.day}T00:00:00Z`)
        d.setUTCDate(d.getUTCDate() + lag)
        const k = collectionKeyOf(c.cari, d.toISOString().slice(0, 10), c.amount)
        const left = counts.get(k) ?? 0
        if (left <= 0) continue
        counts.set(k, left - 1)
        return true
      }
      return false
    }
    // Önce gecikmesiz (aynı gün) eşleşmeler, sonra gecikmeli olanlar: kesin eşleşme öncelikli.
    const ordered = [...collections].sort((a, b) => a.maxLagDays - b.maxLagDays)
    for (const c of ordered) {
      if (consume(alacakCounts, c, c.maxLagDays)) postedCollectionKeys.push(c.key)
      else if (asOfDate && c.transferred && consume(alacakAfterCounts, c, 10)) lateCollectionKeys.push(c.key)
    }

    res.json({
      ok: true,
      asOf: new Date().toISOString(),
      asOfDate: asOfDate || null,
      balances: codes.map((code) => ({ code, balance: balances.get(code.toUpperCase()) ?? 0 })),
      postedInvoiceKeys,
      postedCollectionKeys,
      lateCollectionKeys,
      groups,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.post('/api/cari-balances', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }

    const parsedAsOf = parseYmdDateText(req.body?.asOfDate)
    if (!parsedAsOf.ok) {
      res.status(400).send(parsedAsOf.error)
      return
    }

    const rawCodes = Array.isArray(req.body?.codes) ? (req.body.codes as unknown[]) : []
    const codes = rawCodes
      .map((x) => String(x ?? '').trim())
      .filter((x) => !!x)
      .slice(0, 800)

    const kindRaw = String(req.body?.kind ?? '')
      .trim()
      .toUpperCase()
    const kind = kindRaw === 'OVERDUE' ? 'OVERDUE' : kindRaw === 'NOT_DUE' ? 'NOT_DUE' : 'TOTAL'

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const totalMap = await fetchCariBorcBakiyeleri({ asOfDateYmd: parsedAsOf.date, cariCodes: codes })
    const notDueMap =
      kind === 'OVERDUE' || kind === 'NOT_DUE'
        ? await fetchCariVadesiGelmemisBakiyeleri({ asOfDateYmd: parsedAsOf.date, cariCodes: codes })
        : new Map<string, number>()

    const balances = codes.map((code) => {
      const totalRaw = Number(totalMap.get(code) ?? 0) || 0
      const totalForOverdue = Math.max(0, totalRaw)
      const notDue = Math.max(0, Number(notDueMap.get(code) ?? 0) || 0)
      const overdue = Math.max(0, totalForOverdue - notDue)
      const next = kind === 'OVERDUE' ? overdue : kind === 'NOT_DUE' ? notDue : totalRaw
      return { code, balance: next }
    })
    res.json({ ok: true, balances })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.post('/api/isms-balances', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }

    const asOfRaw = req.body?.asOfDate
    const asOfText = typeof asOfRaw === 'string' ? asOfRaw.trim() : ''
    const parsedAsOf = asOfText ? parseYmdDateText(asOfText) : ({ ok: true, date: '' } as const)
    if (!parsedAsOf.ok) {
      res.status(400).send(parsedAsOf.error)
      return
    }

    const rawCodes = Array.isArray(req.body?.codes) ? (req.body.codes as unknown[]) : []
    const codes = rawCodes
      .map((x) => String(x ?? '').trim())
      .filter((x) => !!x)
      .slice(0, 800)

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const map = await fetchIsmsBakiyeleri({ customerCodes: codes, asOfDateYmd: parsedAsOf.date || null })
    res.json({ ok: true, balances: codes.map((code) => ({ code, balance: Number(map.get(code) ?? 0) || 0 })) })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.post('/api/cari-day-credits', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }

    const parsedDay = parseYmdDateText(req.body?.day)
    if (!parsedDay.ok) {
      res.status(400).send(parsedDay.error)
      return
    }

    const rawCodes = Array.isArray(req.body?.codes) ? (req.body.codes as unknown[]) : []
    const codes = rawCodes
      .map((x) => String(x ?? '').trim())
      .filter((x) => !!x)
      .slice(0, 800)

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const map = await fetchCariGunAlacakToplamlari({ dayYmd: parsedDay.date, cariCodes: codes })
    res.json({
      ok: true,
      credits: codes.map((code) => ({ code, total: Number(map.get(code) ?? 0) || 0 })),
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.post('/api/cari-credit-window', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }

    const parsedStart = parseYmdDateText(req.body?.start)
    if (!parsedStart.ok) {
      res.status(400).send(parsedStart.error)
      return
    }
    const parsedEnd = parseYmdDateText(req.body?.end)
    if (!parsedEnd.ok) {
      res.status(400).send(parsedEnd.error)
      return
    }

    const rawCodes = Array.isArray(req.body?.codes) ? (req.body.codes as unknown[]) : []
    const codes = rawCodes
      .map((x) => String(x ?? '').trim())
      .filter((x) => !!x)
      .slice(0, 800)

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const map = await fetchCariAlacakPencereToplamlari({
      startYmd: parsedStart.date,
      endYmd: parsedEnd.date,
      cariCodes: codes,
    })
    res.json({
      ok: true,
      credits: codes.map((code) => ({ code, total: Number(map.get(code) ?? 0) || 0 })),
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.get('/api/positions', async (req, res) => {
  try {
    const parsedDate = parseQueryDate(req.query.date)
    if (!parsedDate.ok) {
      res.status(400).send(parsedDate.error)
      return
    }
    const depot = typeof req.query.depot === 'string' ? req.query.depot.trim() : ''
    const sourceFileDate = parsedDate.date
    const sourceDepotCode = depot || null

    const pool = await getPool()
    await ensureSchema(pool)
    const r = await pool
      .request()
      .input('SourceFileDate', mssql.Date, sourceFileDate)
      .input('SourceDepotCode', mssql.NVarChar(32), sourceDepotCode).query(`
;WITH base AS (
  SELECT
    i.position_code AS code,
    MAX(dp.description) AS description,
    COUNT(1) AS invoiceCount,
    MAX(m.Status) AS mutabakatStatus,
    MAX(m.DiffAmount) AS mutabakatDiff,
    MAX(CASE WHEN m.OnayIstendi IS NOT NULL AND m.Status <> 'COMPLETED' THEN 1 ELSE 0 END) AS onayBekliyor
  FROM dist2k.FACT_INVOICE i
  LEFT JOIN dist2k.DIM_POSITION dp
    ON dp.position_code = i.position_code
  LEFT JOIN dbo.Mutabakat m
    ON m.PositionCode = i.position_code
    AND @SourceFileDate IS NOT NULL AND m.SourceFileDate = @SourceFileDate
    AND @SourceDepotCode IS NOT NULL AND m.DepotCode = @SourceDepotCode
  WHERE i.position_code IS NOT NULL AND LTRIM(RTRIM(i.position_code)) <> ''
    AND (@SourceFileDate IS NULL OR i.source_file_date = @SourceFileDate)
    AND (@SourceDepotCode IS NULL OR i.source_depot_code = @SourceDepotCode)
  GROUP BY i.position_code
),
nakit_by_pos AS (
  SELECT
    p.position_code,
    SUM(p.amount) AS nakitTutari
  FROM dist2k.FACT_INVOICE_PAYMENT p
  JOIN dist2k.FACT_INVOICE pi ON pi.invoice_code = p.invoice_code AND pi.status <> 'X'
  WHERE p.position_code IS NOT NULL AND LTRIM(RTRIM(p.position_code)) <> ''
    AND (@SourceFileDate IS NULL OR p.source_file_date = @SourceFileDate)
    AND (@SourceDepotCode IS NULL OR p.source_depot_code = @SourceDepotCode)
    AND (
      UPPER(LTRIM(RTRIM(ISNULL(p.paymentform_code, '')))) IN ('CASH', 'NAKIT')
      OR LOWER(LTRIM(RTRIM(ISNULL(p.paymentform_desc, '')))) LIKE '%nakit%'
    )
  GROUP BY p.position_code
),
vadetah_by_pos AS (
  SELECT
    c.position_code,
    SUM(c.amount) AS vadeliTahsilatTutari
  FROM dist2k.FACT_COLLECTION c
  WHERE c.position_code IS NOT NULL AND LTRIM(RTRIM(c.position_code)) <> ''
    AND (@SourceFileDate IS NULL OR c.source_file_date = @SourceFileDate)
    AND (@SourceDepotCode IS NULL OR c.source_depot_code = @SourceDepotCode)
    AND (
      UPPER(LTRIM(RTRIM(ISNULL(c.paymentform_code, '')))) = 'VADETAH'
      OR LOWER(LTRIM(RTRIM(ISNULL(c.paymentform_desc, '')))) = 'vadeli tahsilat'
    )
  GROUP BY c.position_code
)
SELECT
  b.code,
  b.description,
  b.invoiceCount,
  b.mutabakatStatus,
  CAST(b.mutabakatDiff AS DECIMAL(18, 2)) AS mutabakatDiff,
  CAST(b.onayBekliyor AS BIT) AS onayBekliyor,
  CAST(ISNULL(n.nakitTutari, 0) + ISNULL(v.vadeliTahsilatTutari, 0) AS DECIMAL(18, 2)) AS torbaTutari
FROM base b
LEFT JOIN nakit_by_pos n ON n.position_code = b.code
LEFT JOIN vadetah_by_pos v ON v.position_code = b.code
ORDER BY b.code
`)
    const temsilci = res.locals.temsilci as Temsilci | undefined
    res.json({ ok: true, positions: (r.recordset ?? []).filter((p) => !temsilci || kendisininMi(temsilci, p.code)) })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.get('/api/positions/:code', async (req, res) => {
  try {
    const positionCode = String(req.params.code ?? '').trim()
    if (!positionCode) {
      res.status(400).send('Eksik pozisyon kodu')
      return
    }

    const parsedDate = parseQueryDate(req.query.date)
    if (!parsedDate.ok) {
      res.status(400).send(parsedDate.error)
      return
    }
    const depot = typeof req.query.depot === 'string' ? req.query.depot.trim() : ''
    const sourceFileDate = parsedDate.date
    const sourceDepotCode = depot || null

    const pool = await getPool()
    await ensureSchema(pool)

    const invRes = await pool
      .request()
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .input('SourceFileDate', mssql.Date, sourceFileDate)
      .input('SourceDepotCode', mssql.NVarChar(32), sourceDepotCode)
      .query(
        `
SELECT
  i.invoice_code AS Code,
  i.is_edos AS IsEdos,
  CAST(NULL AS INT) AS ReturnGoodsCount,
  i.legal_number AS LegalNumber,
  i.status AS Status,
  i.sales_type AS SalesType,
  i.issue_date AS IssueDate,
  i.due_date AS DueDate,
  i.credit_days AS CreditDays,
  i.net_amount AS NetAmount,
  CAST(NULL AS DECIMAL(18,4)) AS GrossAmount,
  i.outstanding_amount AS OutstandingAmount,
  i.tax_amount AS TaxAmount,
  i.total_discount AS TotalDiscount,
  i.customer_code AS CustomerCode,
  c.registered_name AS CustomerName,
  c.tax_number AS CustomerTaxNumber,
  c.license_number AS CustomerLicenseNumber,
  i.position_code AS PositionCode,
  p.description AS PositionDescription,
  i.source_file_name AS SourceFileName,
  i.source_file_date AS SourceFileDate,
  i.source_depot_code AS SourceDepotCode
FROM dist2k.FACT_INVOICE i
LEFT JOIN dist2k.DIM_CUSTOMER c ON c.customer_code = i.customer_code
LEFT JOIN dist2k.DIM_POSITION p ON p.position_code = i.position_code
WHERE i.position_code = @PositionCode
  AND (@SourceFileDate IS NULL OR i.source_file_date = @SourceFileDate)
  AND (@SourceDepotCode IS NULL OR i.source_depot_code = @SourceDepotCode)
ORDER BY i.invoice_code
`,
      )

    const detailRes = await pool
      .request()
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .input('SourceFileDate', mssql.Date, sourceFileDate)
      .input('SourceDepotCode', mssql.NVarChar(32), sourceDepotCode)
      .query(
        `
SELECT
  d.invoice_code AS InvoiceCode,
  d.line_no AS LineNumber,
  pr.sequence_no AS ProductSequence,
  d.product_code AS ProductCode,
  pr.description AS ProductDescription,
  d.quantity AS Quantity,
  d.net_amount AS NetAmount,
  d.gross_amount AS GrossAmount,
  d.price AS Price,
  d.availability AS Availability
FROM dist2k.FACT_INVOICE_LINE d
JOIN dist2k.FACT_INVOICE i ON i.invoice_code = d.invoice_code
LEFT JOIN dist2k.DIM_PRODUCT pr ON pr.product_code = d.product_code
WHERE i.position_code = @PositionCode
  AND (@SourceFileDate IS NULL OR i.source_file_date = @SourceFileDate)
  AND (@SourceDepotCode IS NULL OR i.source_depot_code = @SourceDepotCode)
ORDER BY d.invoice_code, d.line_no
`,
      )

    const payRes = await pool
      .request()
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .input('SourceFileDate', mssql.Date, sourceFileDate)
      .input('SourceDepotCode', mssql.NVarChar(32), sourceDepotCode)
      .query(
        `
SELECT
  c.collection_code AS PaymentKey,
  c.invoice_code AS InvoiceCode,
  c.collection_code AS Code,
  c.issue_date AS IssueDate,
  c.amount AS Amount,
  c.paymentform_code AS PaymentFormCode,
  c.paymentform_desc AS PaymentFormDescription,
  c.customer_code AS CustomerCode,
  cu.registered_name AS CustomerName,
  cu.tax_number AS CustomerTaxNumber,
  cu.license_number AS CustomerLicenseNumber,
  c.position_code AS PositionCode,
  p.description AS PositionDescription,
  c.source_file_name AS SourceFileName,
  c.source_file_date AS SourceFileDate,
  c.source_depot_code AS SourceDepotCode
FROM dist2k.FACT_COLLECTION c
LEFT JOIN dist2k.DIM_CUSTOMER cu ON cu.customer_code = c.customer_code
LEFT JOIN dist2k.DIM_POSITION p ON p.position_code = c.position_code
WHERE c.position_code = @PositionCode
  AND (@SourceFileDate IS NULL OR c.source_file_date = @SourceFileDate)
  AND (@SourceDepotCode IS NULL OR c.source_depot_code = @SourceDepotCode)
ORDER BY c.collection_code
`,
      )

    const invPayRes = await pool
      .request()
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .input('SourceFileDate', mssql.Date, sourceFileDate)
      .input('SourceDepotCode', mssql.NVarChar(32), sourceDepotCode)
      .query(
        `
SELECT
  p.invoice_code AS InvoiceCode,
  p.payment_code AS Code,
  p.issue_date AS IssueDate,
  p.amount AS Amount,
  p.paymentform_code AS PaymentFormCode,
  p.paymentform_desc AS PaymentFormDescription
FROM dist2k.FACT_INVOICE_PAYMENT p
JOIN dist2k.FACT_INVOICE i ON i.invoice_code = p.invoice_code
WHERE i.position_code = @PositionCode
  AND (@SourceFileDate IS NULL OR i.source_file_date = @SourceFileDate)
  AND (@SourceDepotCode IS NULL OR i.source_depot_code = @SourceDepotCode)
ORDER BY p.payment_code
`,
      )

    const invAllocRes = await pool
      .request()
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .input('SourceFileDate', mssql.Date, sourceFileDate)
      .input('SourceDepotCode', mssql.NVarChar(32), sourceDepotCode)
      .query(
        `
SELECT ia.InvoiceCode, ia.AllocationsJson
FROM dbo.InvoiceAllocations ia
JOIN dist2k.FACT_INVOICE i ON i.invoice_code = ia.InvoiceCode
WHERE i.position_code = @PositionCode
  AND (@SourceFileDate IS NULL OR i.source_file_date = @SourceFileDate)
  AND (@SourceDepotCode IS NULL OR i.source_depot_code = @SourceDepotCode)
`,
      )

    const payAllocRes = await pool
      .request()
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .input('SourceFileDate', mssql.Date, sourceFileDate)
      .input('SourceDepotCode', mssql.NVarChar(32), sourceDepotCode)
      .query(
        `
SELECT pa.PaymentKey, pa.AllocationsJson
FROM dbo.PaymentAllocations pa
JOIN dist2k.FACT_COLLECTION c ON c.collection_code = pa.PaymentKey
WHERE c.position_code = @PositionCode
  AND (@SourceFileDate IS NULL OR c.source_file_date = @SourceFileDate)
  AND (@SourceDepotCode IS NULL OR c.source_depot_code = @SourceDepotCode)
`,
      )

    const invoices = (invRes.recordset ?? []).map((row) => ({
      code: String(row.Code),
      isEdos: row.IsEdos != null ? Boolean(row.IsEdos) : undefined,
      returnGoodsCount: typeof row.ReturnGoodsCount === 'number' ? row.ReturnGoodsCount : undefined,
      legalNumber: row.LegalNumber ?? undefined,
      status: row.Status ?? undefined,
      salesType: String(row.SalesType ?? ''),
      issueDate: row.IssueDate ? new Date(row.IssueDate).toISOString() : undefined,
      dueDate: row.DueDate ? new Date(row.DueDate).toISOString() : undefined,
      creditDays: typeof row.CreditDays === 'number' ? row.CreditDays : undefined,
      netAmount: Number(row.NetAmount ?? 0),
      grossAmount: row.GrossAmount != null ? Number(row.GrossAmount) : undefined,
      outstandingAmount: row.OutstandingAmount != null ? Number(row.OutstandingAmount) : undefined,
      taxAmount: row.TaxAmount != null ? Number(row.TaxAmount) : undefined,
      totalDiscount: row.TotalDiscount != null ? Number(row.TotalDiscount) : undefined,
      customer: {
        code: row.CustomerCode ?? undefined,
        registeredName: String(row.CustomerName ?? ''),
        taxNumber: row.CustomerTaxNumber ?? undefined,
        licenseNumber: row.CustomerLicenseNumber ?? undefined,
      },
      position: {
        code: String(row.PositionCode ?? ''),
        description: row.PositionDescription ?? undefined,
      },
      payments: [] as Array<{
        code?: string
        issueDate?: string
        amount: number
        paymentFormCode?: string
        paymentFormDescription?: string
      }>,
      details: [] as Array<{
        product: { sequence?: number; code?: string; description?: string }
        quantity?: number
        netAmount?: number
        grossAmount?: number
        price?: number
        availability?: number
      }>,
      source: row.SourceFileName
        ? {
            fileName: String(row.SourceFileName),
            fileDate: row.SourceFileDate ? new Date(row.SourceFileDate).toISOString().slice(0, 10) : undefined,
            depotCode: row.SourceDepotCode ?? undefined,
          }
        : undefined,
    }))

    const collections = (payRes.recordset ?? []).map((row) => ({
      paymentKey: String(row.PaymentKey),
      invoiceCode: row.InvoiceCode ?? undefined,
      code: row.Code ?? undefined,
      issueDate: row.IssueDate ? new Date(row.IssueDate).toISOString() : undefined,
      amount: Number(row.Amount ?? 0),
      paymentFormCode: row.PaymentFormCode ?? undefined,
      paymentFormDescription: row.PaymentFormDescription ?? undefined,
      customer: {
        code: row.CustomerCode ?? undefined,
        registeredName: String(row.CustomerName ?? ''),
        taxNumber: row.CustomerTaxNumber ?? undefined,
        licenseNumber: row.CustomerLicenseNumber ?? undefined,
      },
      position: {
        code: String(row.PositionCode ?? ''),
        description: row.PositionDescription ?? undefined,
      },
      source: row.SourceFileName
        ? {
            fileName: String(row.SourceFileName),
            fileDate: row.SourceFileDate ? new Date(row.SourceFileDate).toISOString().slice(0, 10) : undefined,
            depotCode: row.SourceDepotCode ?? undefined,
          }
        : undefined,
    }))

    const paymentsByInvoiceCode = new Map<
      string,
      Array<{
        code?: string
        issueDate?: string
        amount: number
        paymentFormCode?: string
        paymentFormDescription?: string
      }>
    >()
    for (const row of invPayRes.recordset ?? []) {
      const invoiceCode = String(row.InvoiceCode ?? '').trim()
      if (!invoiceCode) continue
      const arr = paymentsByInvoiceCode.get(invoiceCode) ?? []
      arr.push({
        code: row.Code ?? undefined,
        issueDate: row.IssueDate ? new Date(row.IssueDate).toISOString() : undefined,
        amount: Number(row.Amount ?? 0),
        paymentFormCode: row.PaymentFormCode ?? undefined,
        paymentFormDescription: row.PaymentFormDescription ?? undefined,
      })
      paymentsByInvoiceCode.set(invoiceCode, arr)
    }

    for (const inv of invoices) {
      inv.payments = paymentsByInvoiceCode.get(inv.code) ?? []
    }

    const detailsByInvoiceCode = new Map<
      string,
      Array<{
        product: { sequence?: number; code?: string; description?: string }
        quantity?: number
        netAmount?: number
        grossAmount?: number
        price?: number
        availability?: number
      }>
    >()
    for (const row of detailRes.recordset ?? []) {
      const invoiceCode = String(row.InvoiceCode ?? '').trim()
      if (!invoiceCode) continue
      const arr = detailsByInvoiceCode.get(invoiceCode) ?? []
      arr.push({
        product: {
          sequence:
            typeof row.ProductSequence === 'number'
              ? row.ProductSequence
              : row.ProductSequence != null
                ? Number(row.ProductSequence)
                : undefined,
          code: row.ProductCode ?? undefined,
          description: row.ProductDescription ?? undefined,
        },
        quantity: row.Quantity != null ? Number(row.Quantity) : undefined,
        netAmount: row.NetAmount != null ? Number(row.NetAmount) : undefined,
        grossAmount: row.GrossAmount != null ? Number(row.GrossAmount) : undefined,
        price: row.Price != null ? Number(row.Price) : undefined,
        availability: row.Availability != null ? Number(row.Availability) : undefined,
      })
      detailsByInvoiceCode.set(invoiceCode, arr)
    }

    for (const inv of invoices) {
      inv.details = detailsByInvoiceCode.get(inv.code) ?? []
    }

    const invoiceAllocations: Record<string, unknown> = {}
    for (const row of invAllocRes.recordset ?? []) {
      const code = String(row.InvoiceCode)
      const raw = String(row.AllocationsJson ?? '')
      if (!raw) continue
      try {
        invoiceAllocations[code] = JSON.parse(raw)
      } catch {
        invoiceAllocations[code] = []
      }
    }

    const paymentAllocations: Record<string, unknown> = {}
    for (const row of payAllocRes.recordset ?? []) {
      const key = String(row.PaymentKey)
      const raw = String(row.AllocationsJson ?? '')
      if (!raw) continue
      try {
        paymentAllocations[key] = JSON.parse(raw)
      } catch {
        paymentAllocations[key] = []
      }
    }

    res.json({
      ok: true,
      positionCode,
      invoices,
      collections,
      invoiceAllocations,
      paymentAllocations,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.get('/api/mutabakat', async (req, res) => {
  try {
    const parsedDate = parseQueryDate(req.query.date)
    if (!parsedDate.ok || !parsedDate.date) {
      res.status(400).send(parsedDate.ok ? 'Tarih zorunlu' : parsedDate.error)
      return
    }
    const depot = typeof req.query.depot === 'string' ? req.query.depot.trim() : ''
    const position = typeof req.query.position === 'string' ? req.query.position.trim() : ''
    if (!depot || !position) {
      res.status(400).send('Depo ve pozisyon zorunlu')
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const r = await pool
      .request()
      .input('SourceFileDate', mssql.Date, parsedDate.date)
      .input('DepotCode', mssql.NVarChar(32), depot)
      .input('PositionCode', mssql.NVarChar(64), position)
      .query(
        `
SELECT TOP 1
  SourceFileDate,
  DepotCode,
  PositionCode,
  Mode,
  TorbaTutari,
  EnteredAmount,
  AdjustmentAmount,
  DiffAmount,
  CashJson,
  BankName,
  BankDepositAmount,
  DekontNo,
  BankExplanation,
  BankReceiptDateTime,
  DekontlarJson,
  OnayIstendi,
  OnayIsteyen,
  GeriNedeni,
  GeriGonderen,
  AdjustmentsJson,
  Status,
  UpdatedBy,
  UpdatedAt,
  CompletedBy,
  CompletedAt
FROM dbo.Mutabakat
WHERE SourceFileDate = @SourceFileDate
  AND DepotCode = @DepotCode
  AND PositionCode = @PositionCode
`,
      )

    const row = r.recordset?.[0] as
      | {
          SourceFileDate: Date
          DepotCode: string
          PositionCode: string
          Mode: string
          TorbaTutari: unknown
          EnteredAmount: unknown
          AdjustmentAmount: unknown
          DiffAmount: unknown
          CashJson: string | null
          BankName: string | null
          BankDepositAmount: unknown
          DekontNo: string | null
          BankExplanation: string | null
          BankReceiptDateTime: Date | null
          AdjustmentsJson: string | null
          Status: string
          UpdatedBy: string | null
          UpdatedAt: Date | null
          CompletedBy: string | null
          CompletedAt: Date | null
        }
      | undefined

    if (!row) {
      res.json({ ok: true, record: null })
      return
    }

    let cashJson: unknown = undefined
    if (row.CashJson) {
      try {
        cashJson = JSON.parse(row.CashJson)
      } catch {
        cashJson = undefined
      }
    }
    let adjustments: unknown = undefined
    if (row.AdjustmentsJson) {
      try {
        adjustments = JSON.parse(row.AdjustmentsJson)
      } catch {
        adjustments = undefined
      }
    }

    res.json({
      ok: true,
      record: {
        sourceFileDate: row.SourceFileDate.toISOString().slice(0, 10),
        depotCode: row.DepotCode,
        positionCode: row.PositionCode,
        mode: row.Mode,
        torbaTutari: Number(row.TorbaTutari ?? 0),
        enteredAmount: Number(row.EnteredAmount ?? 0),
        adjustmentAmount: Number(row.AdjustmentAmount ?? 0),
        diffAmount: Number(row.DiffAmount ?? 0),
        cashJson,
        bankName: row.BankName ?? undefined,
        bankDepositAmount: row.BankDepositAmount != null ? Number(row.BankDepositAmount) : undefined,
        dekontNo: row.DekontNo ?? undefined,
        bankExplanation: row.BankExplanation ?? undefined,
        bankReceiptDateTime: row.BankReceiptDateTime ? new Date(row.BankReceiptDateTime).toISOString() : undefined,
        dekontlar: dekontlariOku(row),
        ...onayBilgisi(row),
        adjustments: Array.isArray(adjustments) ? adjustments : undefined,
        status: row.Status,
        updatedBy: row.UpdatedBy ?? undefined,
        updatedAt: row.UpdatedAt ? new Date(row.UpdatedAt).toISOString() : undefined,
        completedBy: row.CompletedBy ?? undefined,
        completedAt: row.CompletedAt ? new Date(row.CompletedAt).toISOString() : undefined,
      },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

async function archiveMutabakatSnapshot(args: {
  pool: mssql.ConnectionPool
  sourceFileDate: Date
  depotCode: string
  positionCode: string
  action: 'SAVE' | 'COMPLETE' | 'REOPEN'
  gerekce?: string
  userName: string
}) {
  const mutabakatRes = await args.pool
    .request()
    .input('SourceFileDate', mssql.Date, args.sourceFileDate)
    .input('DepotCode', mssql.NVarChar(32), args.depotCode)
    .input('PositionCode', mssql.NVarChar(64), args.positionCode)
    .query(
      `
SELECT TOP 1
  SourceFileDate,
  DepotCode,
  PositionCode,
  Mode,
  TorbaTutari,
  EnteredAmount,
  AdjustmentAmount,
  DiffAmount,
  CashJson,
  BankName,
  BankDepositAmount,
  DekontNo,
  BankExplanation,
  BankReceiptDateTime,
  DekontlarJson,
  OnayIstendi,
  OnayIsteyen,
  GeriNedeni,
  GeriGonderen,
  AdjustmentsJson,
  Status,
  UpdatedBy,
  UpdatedAt,
  CompletedBy,
  CompletedAt
FROM dbo.Mutabakat
WHERE SourceFileDate = @SourceFileDate
  AND DepotCode = @DepotCode
  AND PositionCode = @PositionCode
`,
    )

  const mutabakatRow = mutabakatRes.recordset?.[0] as any
  const invRes = await args.pool
    .request()
    .input('PositionCode', mssql.NVarChar(64), args.positionCode)
    .input('SourceFileDate', mssql.Date, args.sourceFileDate)
    .input('SourceDepotCode', mssql.NVarChar(32), args.depotCode)
    .query(
      `
SELECT
  i.invoice_code AS InvoiceCode,
  i.legal_number AS LegalNumber,
  i.status AS Status,
  i.sales_type AS SalesType,
  i.issue_date AS IssueDate,
  i.due_date AS DueDate,
  i.net_amount AS NetAmount,
  i.outstanding_amount AS OutstandingAmount,
  i.customer_code AS CustomerCode,
  c.registered_name AS CustomerName
FROM dist2k.FACT_INVOICE i
LEFT JOIN dist2k.DIM_CUSTOMER c ON c.customer_code = i.customer_code
WHERE i.position_code = @PositionCode
  AND i.source_file_date = @SourceFileDate
  AND i.source_depot_code = @SourceDepotCode
ORDER BY i.invoice_code
`,
    )

  const colRes = await args.pool
    .request()
    .input('PositionCode', mssql.NVarChar(64), args.positionCode)
    .input('SourceFileDate', mssql.Date, args.sourceFileDate)
    .input('SourceDepotCode', mssql.NVarChar(32), args.depotCode)
    .query(
      `
SELECT
  c.collection_code AS PaymentKey,
  c.invoice_code AS InvoiceCode,
  c.issue_date AS IssueDate,
  c.amount AS Amount,
  c.paymentform_code AS PaymentFormCode,
  c.paymentform_desc AS PaymentFormDescription,
  c.customer_code AS CustomerCode,
  cu.registered_name AS CustomerName
FROM dist2k.FACT_COLLECTION c
LEFT JOIN dist2k.DIM_CUSTOMER cu ON cu.customer_code = c.customer_code
WHERE c.position_code = @PositionCode
  AND c.source_file_date = @SourceFileDate
  AND c.source_depot_code = @SourceDepotCode
ORDER BY c.collection_code
`,
    )

  const invAllocRes = await args.pool
    .request()
    .input('PositionCode', mssql.NVarChar(64), args.positionCode)
    .input('SourceFileDate', mssql.Date, args.sourceFileDate)
    .input('SourceDepotCode', mssql.NVarChar(32), args.depotCode)
    .query(
      `
SELECT ia.InvoiceCode, ia.AllocationsJson
FROM dbo.InvoiceAllocations ia
JOIN dist2k.FACT_INVOICE i ON i.invoice_code = ia.InvoiceCode
WHERE i.position_code = @PositionCode
  AND i.source_file_date = @SourceFileDate
  AND i.source_depot_code = @SourceDepotCode
`,
    )

  const payAllocRes = await args.pool
    .request()
    .input('PositionCode', mssql.NVarChar(64), args.positionCode)
    .input('SourceFileDate', mssql.Date, args.sourceFileDate)
    .input('SourceDepotCode', mssql.NVarChar(32), args.depotCode)
    .query(
      `
SELECT pa.PaymentKey, pa.AllocationsJson
FROM dbo.PaymentAllocations pa
JOIN dist2k.FACT_COLLECTION c ON c.collection_code = pa.PaymentKey
WHERE c.position_code = @PositionCode
  AND c.source_file_date = @SourceFileDate
  AND c.source_depot_code = @SourceDepotCode
`,
    )

  const invoiceAllocationsByCode: Record<string, string> = {}
  for (const row of invAllocRes.recordset ?? []) {
    const code = String((row as any)?.InvoiceCode ?? '').trim()
    const raw = String((row as any)?.AllocationsJson ?? '').trim()
    if (!code || !raw) continue
    invoiceAllocationsByCode[code] = raw
  }

  const paymentAllocationsByKey: Record<string, string> = {}
  for (const row of payAllocRes.recordset ?? []) {
    const key = String((row as any)?.PaymentKey ?? '').trim()
    const raw = String((row as any)?.AllocationsJson ?? '').trim()
    if (!key || !raw) continue
    paymentAllocationsByKey[key] = raw
  }

  const snapshot = {
    meta: {
      generatedAtUtc: new Date().toISOString(),
      action: args.action,
      userName: args.userName,
      gerekce: args.gerekce,
    },
    key: {
      sourceFileDate: args.sourceFileDate.toISOString().slice(0, 10),
      depotCode: args.depotCode,
      positionCode: args.positionCode,
    },
    mutabakat: mutabakatRow ?? null,
    invoices: invRes.recordset ?? [],
    collections: colRes.recordset ?? [],
    invoiceAllocationsByCode,
    paymentAllocationsByKey,
  }

  await args.pool
    .request()
    .input('SourceFileDate', mssql.Date, args.sourceFileDate)
    .input('DepotCode', mssql.NVarChar(32), args.depotCode)
    .input('PositionCode', mssql.NVarChar(64), args.positionCode)
    .input('Action', mssql.NVarChar(16), args.action)
    .input('SnapshotJson', mssql.NVarChar(mssql.MAX), JSON.stringify(snapshot))
    .input('CreatedBy', mssql.NVarChar(64), args.userName)
    .query(
      `
INSERT INTO dbo.MutabakatArchive (SourceFileDate, DepotCode, PositionCode, Action, SnapshotJson, CreatedBy)
VALUES (@SourceFileDate, @DepotCode, @PositionCode, @Action, @SnapshotJson, @CreatedBy)
`,
    )
}

app.post('/api/mutabakat', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }

    const parsedDate = parseQueryDate(req.body?.sourceFileDate)
    if (!parsedDate.ok || !parsedDate.date) {
      res.status(400).send(parsedDate.ok ? 'Tarih zorunlu' : parsedDate.error)
      return
    }

    const depotCode = String(req.body?.depotCode ?? '').trim()
    const positionCode = String(req.body?.positionCode ?? '').trim()
    const mode = String(req.body?.mode ?? '')
      .trim()
      .toUpperCase()
    if (!depotCode || !positionCode || (mode !== 'NAKIT' && mode !== 'BANKA' && mode !== 'KARMA')) {
      res.status(400).send('Eksik alan')
      return
    }

    const torbaTutari = toNumberFlexible(req.body?.torbaTutari) ?? toNumberOrUndef(req.body?.torbaTutari) ?? null
    const enteredAmount = toNumberFlexible(req.body?.enteredAmount) ?? toNumberOrUndef(req.body?.enteredAmount) ?? null
    if (torbaTutari == null || enteredAmount == null) {
      res.status(400).send('Tutar zorunlu')
      return
    }

    const adjustments = req.body?.adjustments
    const adjustmentsJson = Array.isArray(adjustments) ? JSON.stringify(adjustments) : null
    const adjustmentAmount = Array.isArray(adjustments)
      ? adjustments.reduce((s: number, a: any) => {
          const t = String(a?.type ?? '')
            .trim()
            .toUpperCase()
          if (t === 'GELMEYEN_HAVALE_NAKIT') return s
          return s + (toNumberFlexible(a?.amount) ?? toNumberOrUndef(a?.amount) ?? 0)
        }, 0)
      : 0
    const diffAmount = enteredAmount + adjustmentAmount - torbaTutari

    const cashJson = req.body?.cashJson
    const cashJsonStr = cashJson != null ? JSON.stringify(cashJson) : null
    const rawCounterSelections: Array<{
      deviceIp?: unknown
      receiptId?: unknown
      transactionDateTime?: unknown
      autoNo?: unknown
    }> = []
    if (cashJson && typeof cashJson === 'object') {
      const list = (cashJson as any).counterSelections
      if (Array.isArray(list)) {
        for (const item of list) {
          if (item && typeof item === 'object') rawCounterSelections.push(item)
        }
      }
      const single = (cashJson as any).counterSelection
      if (single && typeof single === 'object') rawCounterSelections.push(single)
    }
    const cashCounterSelections = rawCounterSelections
      .map((s) => {
        const rawReceiptId = String(s?.receiptId ?? '').trim()
        const transactionDateTime = typeof s?.transactionDateTime === 'string' ? s.transactionDateTime : ''
        const receiptId = buildCounterId({ rawId: rawReceiptId, transactionDateTime })
        const deviceIp = normalizeIpText(s?.deviceIp)
        const autoNo = String(s?.autoNo ?? '').trim() || null
        const receiptDateTime = safeDate(transactionDateTime)
        return { deviceIp, receiptId, rawReceiptId, transactionDateTime, autoNo, receiptDateTime }
      })
      .filter((x) => !!x.receiptId)
    const dekont = dekontlariHazirla(req.body ?? {})
    if ('hata' in dekont) {
      res.status(400).send(dekont.hata)
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const temsilci = res.locals.temsilci as Temsilci | undefined
    if (temsilci && cashCounterSelections.length > 0) {
      res.status(403).send('Sayım fişini yalnızca muhasebe seçebilir')
      return
    }
    if (temsilci) {
      const o = await pool.request().input('Tarih', mssql.Date, parsedDate.date).input('Depo', mssql.NVarChar(32), depotCode).input('Pozisyon', mssql.NVarChar(64), positionCode)
        .query("SELECT OnayIstendi FROM dbo.Mutabakat WHERE SourceFileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon AND Status <> 'COMPLETED'")
      if (o.recordset?.[0]?.OnayIstendi) {
        res.status(409).send('Hesap onay bekliyor. Değiştirmek için önce geri çekin.')
        return
      }
    }

    if (
      (mode === 'NAKIT' || mode === 'KARMA') &&
      cashCounterSelections.length > 0 &&
      cashCounterSelections.some((x) => !x.deviceIp)
    ) {
      const ipRes = await pool
        .request()
        .input('DepotCode', mssql.NVarChar(32), depotCode)
        .query('SELECT TOP 1 DeviceIp FROM dbo.DepotCashDeviceSettings WHERE DepotCode = @DepotCode')
      const ip = (ipRes.recordset?.[0] as { DeviceIp?: unknown } | undefined)?.DeviceIp
      const depotDeviceIp = normalizeIpText(ip)
      if (depotDeviceIp) {
        for (const sel of cashCounterSelections) {
          if (!sel.deviceIp) sel.deviceIp = depotDeviceIp
        }
      }
    }

    const existing = await pool
      .request()
      .input('SourceFileDate', mssql.Date, parsedDate.date)
      .input('DepotCode', mssql.NVarChar(32), depotCode)
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .query(
        `
SELECT TOP 1 Status
FROM dbo.Mutabakat
WHERE SourceFileDate = @SourceFileDate
  AND DepotCode = @DepotCode
  AND PositionCode = @PositionCode
`,
      )
    const existingStatus = (existing.recordset?.[0]?.Status as string | undefined) ?? null
    if (existingStatus === 'COMPLETED') {
      res.status(409).send('Mutabakat tamamlanmış')
      return
    }

    if ((mode === 'NAKIT' || mode === 'KARMA') && cashCounterSelections.length > 0) {
      const deviceIps = Array.from(new Set(cashCounterSelections.map((x) => x.deviceIp).filter(Boolean)))
      for (const deviceIp of deviceIps) {
        const usedCheck = await pool
          .request()
          .input('DeviceIp', mssql.NVarChar(128), deviceIp)
          .input('SourceFileDate', mssql.Date, parsedDate.date)
          .input('DepotCode', mssql.NVarChar(32), depotCode)
          .input('PositionCode', mssql.NVarChar(64), positionCode).query(`
SELECT ReceiptId, ReceiptDateTime
FROM dbo.MutabakatCashReceiptUsageItems
WHERE DeviceIp = @DeviceIp
  AND NOT (SourceFileDate = @SourceFileDate AND DepotCode = @DepotCode AND PositionCode = @PositionCode)
`)
        const usedIds = new Set<string>()
        for (const row of usedCheck.recordset ?? []) {
          const receiptId = String((row as any)?.ReceiptId ?? '').trim()
          const dt = (row as any)?.ReceiptDateTime
          const dtIso = dt instanceof Date ? dt.toISOString() : String(dt ?? '').trim()
          const variants = buildReceiptIdVariants({ rawId: receiptId, transactionDateTime: dtIso })
          for (const v of variants) usedIds.add(v)
        }
        const selectionsForIp = cashCounterSelections.filter((x) => x.deviceIp === deviceIp)
        for (const sel of selectionsForIp) {
          const selectedVariants = buildReceiptIdVariants({
            rawId: sel.rawReceiptId || sel.receiptId,
            transactionDateTime: sel.receiptDateTime ? sel.receiptDateTime.toISOString() : sel.transactionDateTime,
          })
          for (const v of selectedVariants) {
            if (usedIds.has(v)) {
              res.status(409).send('Secilen sayim daha once kullanilmis')
              return
            }
          }
        }
      }
    }

    await pool
      .request()
      .input('SourceFileDate', mssql.Date, parsedDate.date)
      .input('DepotCode', mssql.NVarChar(32), depotCode)
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .input('Mode', mssql.NVarChar(8), mode)
      .input('TorbaTutari', mssql.Decimal(18, 4), torbaTutari)
      .input('EnteredAmount', mssql.Decimal(18, 4), enteredAmount)
      .input('AdjustmentAmount', mssql.Decimal(18, 4), adjustmentAmount)
      .input('DiffAmount', mssql.Decimal(18, 4), diffAmount)
      .input('CashJson', mssql.NVarChar(mssql.MAX), cashJsonStr)
      .input('BankName', mssql.NVarChar(64), dekont.banka)
      .input('BankDepositAmount', mssql.Decimal(18, 4), dekont.toplam)
      .input('DekontNo', mssql.NVarChar(64), dekont.dekontNo)
      .input('BankExplanation', mssql.NVarChar(512), dekont.aciklama)
      .input('BankReceiptDateTime', mssql.DateTime2(0), dekont.tarih)
      .input('DekontlarJson', mssql.NVarChar(mssql.MAX), dekont.liste.length > 0 ? JSON.stringify(dekont.liste) : null)
      .input('AdjustmentsJson', mssql.NVarChar(mssql.MAX), adjustmentsJson)
      .input('Temsilci', mssql.Bit, !!temsilci)
      .input('UserName', mssql.NVarChar(64), userName)
      .query(
        `
MERGE dbo.Mutabakat WITH (HOLDLOCK) AS t
USING (SELECT
  @SourceFileDate AS SourceFileDate,
  @DepotCode AS DepotCode,
  @PositionCode AS PositionCode,
  @Mode AS Mode,
  @TorbaTutari AS TorbaTutari,
  @EnteredAmount AS EnteredAmount,
  @AdjustmentAmount AS AdjustmentAmount,
  @DiffAmount AS DiffAmount,
  @CashJson AS CashJson,
  @BankName AS BankName,
  @BankDepositAmount AS BankDepositAmount,
  @DekontNo AS DekontNo,
  @BankExplanation AS BankExplanation,
  @BankReceiptDateTime AS BankReceiptDateTime,
  @DekontlarJson AS DekontlarJson,
  @AdjustmentsJson AS AdjustmentsJson,
  @UserName AS UserName
) AS s
ON t.SourceFileDate = s.SourceFileDate AND t.DepotCode = s.DepotCode AND t.PositionCode = s.PositionCode
WHEN MATCHED AND t.Status <> 'COMPLETED' AND (@Temsilci = 0 OR t.OnayIstendi IS NULL) THEN
  UPDATE SET
    Mode = s.Mode,
    TorbaTutari = s.TorbaTutari,
    EnteredAmount = s.EnteredAmount,
    AdjustmentAmount = s.AdjustmentAmount,
    DiffAmount = s.DiffAmount,
    CashJson = s.CashJson,
    BankName = s.BankName,
    BankDepositAmount = s.BankDepositAmount,
    DekontNo = s.DekontNo,
    BankExplanation = s.BankExplanation,
    BankReceiptDateTime = s.BankReceiptDateTime,
    DekontlarJson = s.DekontlarJson,
    AdjustmentsJson = s.AdjustmentsJson,
    YenidenKaydet = 0,
    TemsilciGirdi = CASE WHEN @Temsilci = 1 THEN 1 ELSE t.TemsilciGirdi END,
    OnayIstendi = NULL, OnayIsteyen = NULL, GeriNedeni = NULL, GeriGonderen = NULL,
    UpdatedBy = s.UserName,
    UpdatedAt = SYSUTCDATETIME()
WHEN NOT MATCHED THEN
  INSERT (
    SourceFileDate, DepotCode, PositionCode, Mode,
    TorbaTutari, EnteredAmount, AdjustmentAmount, DiffAmount,
    CashJson, BankName, BankDepositAmount, DekontNo, BankExplanation, BankReceiptDateTime, DekontlarJson, AdjustmentsJson,
    TemsilciGirdi, CreatedBy, UpdatedBy
  )
  VALUES (
    s.SourceFileDate, s.DepotCode, s.PositionCode, s.Mode,
    s.TorbaTutari, s.EnteredAmount, s.AdjustmentAmount, s.DiffAmount,
    s.CashJson, s.BankName, s.BankDepositAmount, s.DekontNo, s.BankExplanation, s.BankReceiptDateTime, s.DekontlarJson, s.AdjustmentsJson,
    @Temsilci, s.UserName, s.UserName
  );
`,
      )

    await pool
      .request()
      .input('SourceFileDate', mssql.Date, parsedDate.date)
      .input('DepotCode', mssql.NVarChar(32), depotCode)
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .query(
        `
DELETE FROM dbo.MutabakatCashReceiptUsageItems
WHERE SourceFileDate = @SourceFileDate
  AND DepotCode = @DepotCode
  AND PositionCode = @PositionCode
`,
      )

    if (mode !== 'BANKA' && cashCounterSelections.length > 0) {
      for (const sel of cashCounterSelections) {
        if (!sel.deviceIp || !sel.receiptId) continue
        await pool
          .request()
          .input('SourceFileDate', mssql.Date, parsedDate.date)
          .input('DepotCode', mssql.NVarChar(32), depotCode)
          .input('PositionCode', mssql.NVarChar(64), positionCode)
          .input('DeviceIp', mssql.NVarChar(128), sel.deviceIp)
          .input('ReceiptId', mssql.NVarChar(64), sel.receiptId)
          .input('ReceiptDateTime', mssql.DateTime2(0), sel.receiptDateTime)
          .input('AutoNo', mssql.NVarChar(64), sel.autoNo)
          .input('SelectedBy', mssql.NVarChar(64), userName)
          .query(
            `
INSERT INTO dbo.MutabakatCashReceiptUsageItems (SourceFileDate, DepotCode, PositionCode, DeviceIp, ReceiptId, ReceiptDateTime, AutoNo, SelectedBy)
VALUES (@SourceFileDate, @DepotCode, @PositionCode, @DeviceIp, @ReceiptId, @ReceiptDateTime, @AutoNo, @SelectedBy)
`,
          )
      }
    }

    const readBack = await pool
      .request()
      .input('SourceFileDate', mssql.Date, parsedDate.date)
      .input('DepotCode', mssql.NVarChar(32), depotCode)
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .query(
        `
SELECT TOP 1
  SourceFileDate,
  DepotCode,
  PositionCode,
  Mode,
  TorbaTutari,
  EnteredAmount,
  AdjustmentAmount,
  DiffAmount,
  CashJson,
  BankName,
  BankDepositAmount,
  DekontNo,
  BankExplanation,
  BankReceiptDateTime,
  DekontlarJson,
  OnayIstendi,
  OnayIsteyen,
  GeriNedeni,
  GeriGonderen,
  AdjustmentsJson,
  Status,
  UpdatedBy,
  UpdatedAt,
  CompletedBy,
  CompletedAt
FROM dbo.Mutabakat
WHERE SourceFileDate = @SourceFileDate
  AND DepotCode = @DepotCode
  AND PositionCode = @PositionCode
`,
      )

    const row = readBack.recordset?.[0] as any
    let outCash: unknown = undefined
    if (row?.CashJson) {
      try {
        outCash = JSON.parse(String(row.CashJson))
      } catch {
        outCash = undefined
      }
    }
    let outAdj: unknown = undefined
    if (row?.AdjustmentsJson) {
      try {
        outAdj = JSON.parse(String(row.AdjustmentsJson))
      } catch {
        outAdj = undefined
      }
    }

    await archiveMutabakatSnapshot({
      pool,
      sourceFileDate: parsedDate.date,
      depotCode,
      positionCode,
      action: 'SAVE',
      userName,
    })

    res.json({
      ok: true,
      record: {
        sourceFileDate: new Date(row.SourceFileDate).toISOString().slice(0, 10),
        depotCode: String(row.DepotCode),
        positionCode: String(row.PositionCode),
        mode: String(row.Mode),
        torbaTutari: Number(row.TorbaTutari ?? 0),
        enteredAmount: Number(row.EnteredAmount ?? 0),
        adjustmentAmount: Number(row.AdjustmentAmount ?? 0),
        diffAmount: Number(row.DiffAmount ?? 0),
        cashJson: outCash,
        bankName: row.BankName ?? undefined,
        bankDepositAmount: row.BankDepositAmount != null ? Number(row.BankDepositAmount) : undefined,
        dekontNo: row.DekontNo ?? undefined,
        bankExplanation: row.BankExplanation ?? undefined,
        bankReceiptDateTime: row.BankReceiptDateTime ? new Date(row.BankReceiptDateTime).toISOString() : undefined,
        dekontlar: dekontlariOku(row),
        ...onayBilgisi(row),
        adjustments: Array.isArray(outAdj) ? outAdj : undefined,
        status: String(row.Status),
        updatedBy: row.UpdatedBy ?? undefined,
        updatedAt: row.UpdatedAt ? new Date(row.UpdatedAt).toISOString() : undefined,
        completedBy: row.CompletedBy ?? undefined,
        completedAt: row.CompletedAt ? new Date(row.CompletedAt).toISOString() : undefined,
      },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

type HesapAnahtari = { tarih: Date; depo: string; pozisyon: string }
const hesapIstegi = (pool: mssql.ConnectionPool, a: HesapAnahtari) =>
  pool.request().input('Tarih', mssql.Date, a.tarih).input('Depo', mssql.NVarChar(32), a.depo).input('Pozisyon', mssql.NVarChar(64), a.pozisyon)
const BU_HESAP = 'SourceFileDate = @Tarih AND DepotCode = @Depo AND PositionCode = @Pozisyon'

/** Hesabın kapatılmasını (ve onaya gönderilmesini) engelleyen ilk sorun. */
async function kapatmaEngeli(pool: mssql.ConnectionPool, a: HesapAnahtari): Promise<[number, string] | null> {
  const r = await hesapIstegi(pool, a).query(`SELECT TOP 1 DiffAmount, Status, YenidenKaydet, AdjustmentsJson FROM dbo.Mutabakat WHERE ${BU_HESAP}`)
  const row = r.recordset?.[0] as { DiffAmount: unknown; Status: string; YenidenKaydet: boolean; AdjustmentsJson: string | null } | undefined
  if (!row) return [404, 'Mutabakat kaydı bulunamadı']
  if (row.Status === 'COMPLETED') return [409, 'Mutabakat zaten tamamlanmış']
  if (row.YenidenKaydet) return [409, 'Veriler değişti, mutabakatı yeniden kaydedin']
  const eksik = eksikCariler(row.AdjustmentsJson)
  if (eksik.length > 0) return [400, eksik.join('. ')]
  const limit = await getMutabakatDiffLimitTl(pool)
  return Math.abs(Number(row.DiffAmount ?? 0)) > limit + 1e-9 ? [400, `Fark izinli limit dışında (±${limit})`] : null
}

const onayBilgisi = (s: Record<string, unknown>) => ({
  onay: s.OnayIstendi ? { isteyen: String(s.OnayIsteyen ?? ''), zaman: new Date(s.OnayIstendi as Date).toISOString() } : undefined,
  geri: s.GeriNedeni ? { neden: String(s.GeriNedeni), kim: String(s.GeriGonderen ?? '') } : undefined,
})

/** Onay akışının uçları: temsilci onaya gönderir ya da geri çeker, muhasebe nedeniyle geri gönderir. */
function onayUcu(yol: string, is: (pool: mssql.ConnectionPool, a: HesapAnahtari, kullanici: string, rol: RoleCode, req: express.Request) => Promise<[number, string] | null>) {
  app.post(`/api/mutabakat/${yol}`, async (req, res) => {
    try {
      const kullanici = String(req.header('x-user') ?? '').trim()
      const tarih = parseQueryDate(req.body?.sourceFileDate)
      const depo = String(req.body?.depotCode ?? '').trim()
      const pozisyon = String(req.body?.positionCode ?? '').trim()
      if (!tarih.ok || !tarih.date || !depo || !pozisyon) {
        res.status(400).send('Eksik alan')
        return
      }
      const pool = await getPool()
      await ensureSchema(pool)
      const u = await requireActiveUser(pool, kullanici)
      if (!u.active) {
        res.status(401).send('Yetkisiz')
        return
      }
      const hata = await is(pool, { tarih: tarih.date, depo, pozisyon }, kullanici, u.roleCode, req)
      if (hata) res.status(hata[0]).send(hata[1])
      else res.json({ ok: true })
    } catch (e) {
      res.status(500).send(e instanceof Error ? e.message : 'Bilinmeyen hata')
    }
  })
}
onayUcu('onaya-gonder', async (pool, a, kullanici) => {
  const engel = await kapatmaEngeli(pool, a)
  if (engel) return engel
  const r = await hesapIstegi(pool, a).input('Kullanici', mssql.NVarChar(64), kullanici)
    .query(`UPDATE dbo.Mutabakat SET OnayIstendi = SYSUTCDATETIME(), OnayIsteyen = @Kullanici, GeriNedeni = NULL, GeriGonderen = NULL WHERE ${BU_HESAP} AND Status <> 'COMPLETED' AND YenidenKaydet = 0`)
  return r.rowsAffected?.[0] ? null : [409, 'Veriler değişti, mutabakatı yeniden kaydedin']
})
onayUcu('geri-cek', async (pool, a) => {
  const r = await hesapIstegi(pool, a).query(`UPDATE dbo.Mutabakat SET OnayIstendi = NULL, OnayIsteyen = NULL WHERE ${BU_HESAP} AND Status <> 'COMPLETED' AND OnayIstendi IS NOT NULL`)
  return r.rowsAffected?.[0] ? null : [409, 'Hesap onay beklemiyor; onaylanmış ya da geri gönderilmiş olabilir']
})
onayUcu('geri-gonder', async (pool, a, kullanici, rol, req) => {
  if (rol !== 'ADMIN' && rol !== 'PLAN_MUHASEBE') return [403, 'Hesabı yalnızca Admin ya da Planlama/Muhasebe geri gönderebilir']
  const neden = String(req.body?.neden ?? '').trim()
  if (neden.length < 5) return [400, 'Temsilciye neyi düzelteceğini yazın (en az 5 karakter)']
  const r = await hesapIstegi(pool, a).input('Neden', mssql.NVarChar(400), neden.slice(0, 400)).input('Kullanici', mssql.NVarChar(64), kullanici)
    .query(`UPDATE dbo.Mutabakat SET OnayIstendi = NULL, OnayIsteyen = NULL, GeriNedeni = @Neden, GeriGonderen = @Kullanici WHERE ${BU_HESAP} AND Status <> 'COMPLETED' AND OnayIstendi IS NOT NULL`)
  return r.rowsAffected?.[0] ? null : [409, 'Hesap onay beklemiyor']
})

app.post('/api/mutabakat/complete', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }
    const parsedDate = parseQueryDate(req.body?.sourceFileDate)
    if (!parsedDate.ok || !parsedDate.date) {
      res.status(400).send(parsedDate.ok ? 'Tarih zorunlu' : parsedDate.error)
      return
    }
    const depotCode = String(req.body?.depotCode ?? '').trim()
    const positionCode = String(req.body?.positionCode ?? '').trim()
    if (!depotCode || !positionCode) {
      res.status(400).send('Eksik alan')
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const anahtar = { tarih: parsedDate.date, depo: depotCode, pozisyon: positionCode }
    if (active.roleCode !== 'ADMIN' && active.roleCode !== 'PLAN_MUHASEBE' && (await temsilciIzi(pool, anahtar))) {
      res.status(403).send('Temsilcinin girdiği hesabı yalnızca Admin ya da Planlama/Muhasebe onaylayıp kapatabilir')
      return
    }
    const engel = await kapatmaEngeli(pool, anahtar)
    if (engel) {
      res.status(engel[0]).send(engel[1])
      return
    }

    const kapatma = await pool
      .request()
      .input('SourceFileDate', mssql.Date, parsedDate.date)
      .input('DepotCode', mssql.NVarChar(32), depotCode)
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .input('UserName', mssql.NVarChar(64), userName)
      .query(
        `
UPDATE dbo.Mutabakat
SET Status = 'COMPLETED',
    CompletedBy = @UserName,
    CompletedAt = SYSUTCDATETIME(),
    UpdatedBy = @UserName,
    UpdatedAt = SYSUTCDATETIME()
WHERE SourceFileDate = @SourceFileDate
  AND DepotCode = @DepotCode
  AND PositionCode = @PositionCode
  AND Status <> 'COMPLETED'
  AND YenidenKaydet = 0
`,
      )
    if ((kapatma.rowsAffected?.[0] ?? 0) === 0) {
      res.status(409).send('Veriler değişti, mutabakatı yeniden kaydedin')
      return
    }

    const readBack = await pool
      .request()
      .input('SourceFileDate', mssql.Date, parsedDate.date)
      .input('DepotCode', mssql.NVarChar(32), depotCode)
      .input('PositionCode', mssql.NVarChar(64), positionCode)
      .query(
        `
SELECT TOP 1
  SourceFileDate,
  DepotCode,
  PositionCode,
  Mode,
  TorbaTutari,
  EnteredAmount,
  AdjustmentAmount,
  DiffAmount,
  CashJson,
  BankName,
  BankDepositAmount,
  DekontNo,
  BankExplanation,
  BankReceiptDateTime,
  DekontlarJson,
  OnayIstendi,
  OnayIsteyen,
  GeriNedeni,
  GeriGonderen,
  AdjustmentsJson,
  Status,
  UpdatedBy,
  UpdatedAt,
  CompletedBy,
  CompletedAt
FROM dbo.Mutabakat
WHERE SourceFileDate = @SourceFileDate
  AND DepotCode = @DepotCode
  AND PositionCode = @PositionCode
`,
      )

    const rrow = readBack.recordset?.[0] as any
    let outCash: unknown = undefined
    if (rrow?.CashJson) {
      try {
        outCash = JSON.parse(String(rrow.CashJson))
      } catch {
        outCash = undefined
      }
    }
    let outAdj: unknown = undefined
    if (rrow?.AdjustmentsJson) {
      try {
        outAdj = JSON.parse(String(rrow.AdjustmentsJson))
      } catch {
        outAdj = undefined
      }
    }

    await archiveMutabakatSnapshot({
      pool,
      sourceFileDate: parsedDate.date,
      depotCode,
      positionCode,
      action: 'COMPLETE',
      userName,
    })

    // Kapanan pozisyon arka planda Netsis'e karşı kontrol edilir; otomatik aktarım açıksa ve sonuç temizse aktarılır.
    netsis.arkadaKontrol({ tarih: parsedDate.date, depo: depotCode, pozisyon: positionCode, kullanici: userName })

    res.json({
      ok: true,
      record: {
        sourceFileDate: new Date(rrow.SourceFileDate).toISOString().slice(0, 10),
        depotCode: String(rrow.DepotCode),
        positionCode: String(rrow.PositionCode),
        mode: String(rrow.Mode),
        torbaTutari: Number(rrow.TorbaTutari ?? 0),
        enteredAmount: Number(rrow.EnteredAmount ?? 0),
        adjustmentAmount: Number(rrow.AdjustmentAmount ?? 0),
        diffAmount: Number(rrow.DiffAmount ?? 0),
        cashJson: outCash,
        bankName: rrow.BankName ?? undefined,
        bankDepositAmount: rrow.BankDepositAmount != null ? Number(rrow.BankDepositAmount) : undefined,
        dekontNo: rrow.DekontNo ?? undefined,
        bankExplanation: rrow.BankExplanation ?? undefined,
        bankReceiptDateTime: rrow.BankReceiptDateTime ? new Date(rrow.BankReceiptDateTime).toISOString() : undefined,
        dekontlar: dekontlariOku(rrow),
        ...onayBilgisi(rrow),
        adjustments: Array.isArray(outAdj) ? outAdj : undefined,
        status: String(rrow.Status),
        updatedBy: rrow.UpdatedBy ?? undefined,
        updatedAt: rrow.UpdatedAt ? new Date(rrow.UpdatedAt).toISOString() : undefined,
        completedBy: rrow.CompletedBy ?? undefined,
        completedAt: rrow.CompletedAt ? new Date(rrow.CompletedAt).toISOString() : undefined,
      },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.post('/api/mutabakat/reopen', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    const parsedDate = parseQueryDate(req.body?.sourceFileDate)
    const depotCode = String(req.body?.depotCode ?? '').trim()
    const positionCode = String(req.body?.positionCode ?? '').trim()
    const gerekce = String(req.body?.gerekce ?? '').trim()
    const pool = await getPool()
    await ensureSchema(pool)
    if (!userName || !(await requireAdminUser(pool, userName))) {
      res.status(403).send('Hesabı yalnızca yönetici yeniden açabilir')
      return
    }
    if (!parsedDate.ok || !parsedDate.date || !depotCode || !positionCode) {
      res.status(400).send('Eksik alan')
      return
    }
    if (gerekce.length < 5) {
      res.status(400).send('Hesabı neden açtığınızı yazın (en az 5 karakter)')
      return
    }
    const acma = await hesabiAc(pool, { tarih: parsedDate.date, depo: depotCode, pozisyon: positionCode }, userName)
    if (acma !== 'tamam') {
      res.status(409).send(acma === 'acik' ? 'Hesap kapalı değil' : acma === 'loomis' ? LOOMIS_HESAP_MESAJI : AKTARILMIS_MESAJI)
      return
    }
    await archiveMutabakatSnapshot({
      pool,
      sourceFileDate: parsedDate.date,
      depotCode,
      positionCode,
      action: 'REOPEN',
      userName,
      gerekce,
    })
    res.json({ ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

/** Dış bağlantıların durumu; yalnızca okur. */
app.get('/api/baglantilar', async (req, res) => {
  try {
    if (!(await isAdminAuthorized(req, await getPool()))) {
      res.status(403).send('Yetkisiz')
      return
    }
    const dene = async (ad: string, tanimli: boolean, is: () => Promise<string>) => {
      if (!tanimli) return { ad, durum: 'yok' as const, mesaj: 'tanımlı değil' }
      let zaman: NodeJS.Timeout | undefined
      try {
        const sure = new Promise<never>((_, red) => (zaman = setTimeout(() => red(new Error('20 saniyede cevap gelmedi')), 20_000)))
        return { ad, durum: 'tamam' as const, mesaj: await Promise.race([is(), sure]) }
      } catch (e) {
        // Uzak sunucunun uzun cevabı ekrana dökülmesin.
        return { ad, durum: 'hata' as const, mesaj: (e instanceof Error ? e.message : 'Bilinmeyen hata').replace(/\s+/g, ' ').slice(0, 200) }
      } finally {
        clearTimeout(zaman)
      }
    }
    const baglantilar = await Promise.all([
      dene('Manim', hasManimRemoteConfig(), async () => `${(await manimDepo.hesaplar()).length} banka hesabı`),
      dene('ISMS', Boolean(env.ismsSqlServer && env.ismsSqlUser && env.ismsSqlPassword && env.ismsSqlDatabase), async () => {
        const r = await (await getIsmsPool())
          .request()
          .input('Sema', mssql.NVarChar(128), env.ismsSqlSchema.trim() || 'dbo')
          .input('Tablo', mssql.NVarChar(128), env.ismsSqlTable.trim() || 'Cari$')
          .query('SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @Sema AND TABLE_NAME = @Tablo')
        if (!Number(r.recordset?.[0]?.n)) throw new Error(`${env.ismsSqlTable} tablosu görünmüyor`)
        return `${env.ismsSqlDatabase} veritabanı`
      }),
      dene('Netsis', Boolean(env.cariSqlServer && env.cariSqlUser && env.cariSqlPassword && env.cariSqlDatabase), async () => {
        await (await getCariPool()).request().query('SELECT TOP 1 1 AS n FROM dbo.TBLCASABIT WITH (NOLOCK)')
        return cariVeritabani()
      }),
    ])
    res.json({ ok: true, baglantilar })
  } catch (e) {
    res.status(500).send(e instanceof Error ? e.message : 'Bilinmeyen hata')
  }
})

app.get('/api/cari-ara', async (req, res) => {
  try {
    const metin = typeof req.query.q === 'string' ? req.query.q.trim() : ''
    const temsilci = res.locals.temsilci as Temsilci | undefined
    const ara = async () => (temsilci ? temsilciCarileri(await getPool(), temsilci, metin) : cariAra(await getCariPool(), metin))
    res.json({ ok: true, cariler: metin.length < 2 ? [] : await ara() })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.get('/api/mutabakat-archive', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }

    const parsedDate = parseQueryDate(req.query.date)
    if (!parsedDate.ok || !parsedDate.date) {
      res.status(400).send(parsedDate.ok ? 'Tarih zorunlu' : parsedDate.error)
      return
    }
    const depot = typeof req.query.depot === 'string' ? req.query.depot.trim() : ''
    const position = typeof req.query.position === 'string' ? req.query.position.trim() : ''
    if (!depot || !position) {
      res.status(400).send('Depo ve pozisyon zorunlu')
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const q = await pool
      .request()
      .input('SourceFileDate', mssql.Date, parsedDate.date)
      .input('DepotCode', mssql.NVarChar(32), depot)
      .input('PositionCode', mssql.NVarChar(64), position)
      .query(
        `
SELECT TOP 200
  ArchiveId,
  SourceFileDate,
  DepotCode,
  PositionCode,
  Action,
  CreatedAt,
  CreatedBy
FROM dbo.MutabakatArchive
WHERE SourceFileDate = @SourceFileDate
  AND DepotCode = @DepotCode
  AND PositionCode = @PositionCode
ORDER BY CreatedAt DESC, ArchiveId DESC
`,
      )

    const rows = (q.recordset ?? []).map((r: any) => ({
      archiveId: Number(r.ArchiveId ?? 0) || 0,
      sourceFileDate: r.SourceFileDate ? new Date(r.SourceFileDate).toISOString().slice(0, 10) : '',
      depotCode: String(r.DepotCode ?? ''),
      positionCode: String(r.PositionCode ?? ''),
      action: String(r.Action ?? '').toUpperCase(),
      createdAt: r.CreatedAt ? new Date(r.CreatedAt).toISOString() : '',
      createdBy: r.CreatedBy ?? undefined,
    }))

    res.json({ ok: true, rows })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

app.get('/api/mutabakat-archive/:id', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }

    const id = Number(req.params.id)
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).send('Geçersiz arşiv id')
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const q = await pool
      .request()
      .input('ArchiveId', mssql.BigInt, id)
      .query(
        `
SELECT TOP 1
  ArchiveId,
  SourceFileDate,
  DepotCode,
  PositionCode,
  Action,
  SnapshotJson,
  CreatedAt,
  CreatedBy
FROM dbo.MutabakatArchive
WHERE ArchiveId = @ArchiveId
`,
      )

    const r = q.recordset?.[0] as any
    if (!r) {
      res.status(404).send('Arşiv kaydı bulunamadı')
      return
    }

    const row = {
      archiveId: Number(r.ArchiveId ?? 0) || 0,
      sourceFileDate: r.SourceFileDate ? new Date(r.SourceFileDate).toISOString().slice(0, 10) : '',
      depotCode: String(r.DepotCode ?? ''),
      positionCode: String(r.PositionCode ?? ''),
      action: String(r.Action ?? '').toUpperCase(),
      createdAt: r.CreatedAt ? new Date(r.CreatedAt).toISOString() : '',
      createdBy: r.CreatedBy ?? undefined,
    }

    const snapshotJson = String(r.SnapshotJson ?? '')
    try {
      const snapshot = JSON.parse(snapshotJson)
      res.json({ ok: true, row, snapshot })
    } catch {
      res.json({ ok: true, row, snapshotJson })
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

/** Bozuk metinde undefined döner. */
const jsonCoz = (x: unknown): unknown => {
  try {
    return JSON.parse(String(x))
  } catch {
    return undefined
  }
}

app.get('/api/reports/end-of-day', async (req, res) => {
  try {
    const userName = String(req.header('x-user') ?? '').trim()
    if (!userName) {
      res.status(401).send('Yetkisiz')
      return
    }

    const parsedDate = parseQueryDate(req.query.date)
    if (!parsedDate.ok || !parsedDate.date) {
      res.status(400).send(parsedDate.ok ? 'Tarih zorunlu' : parsedDate.error)
      return
    }
    const depotCode = String(req.query.depot ?? '').trim()
    if (!depotCode) {
      res.status(400).send('Depo zorunlu')
      return
    }

    const pool = await getPool()
    await ensureSchema(pool)
    const active = await requireActiveUser(pool, userName)
    if (!active.active) {
      res.status(401).send('Yetkisiz')
      return
    }

    const mutabakatRes = await pool
      .request()
      .input('SourceFileDate', mssql.Date, parsedDate.date)
      .input('DepotCode', mssql.NVarChar(32), depotCode).query(`
SELECT
  m.PositionCode,
  m.BankName,
  m.BankDepositAmount,
  m.DekontlarJson,
  m.CashJson,
  m.AdjustmentsJson,
  m.UpdatedBy,
  m.UpdatedAt,
  r.RepresentativeName
FROM dbo.Mutabakat m
LEFT JOIN dbo.PositionRepresentativeMap r ON r.PositionCode = m.PositionCode
WHERE m.SourceFileDate = @SourceFileDate
  AND m.DepotCode = @DepotCode
  AND m.Status = 'COMPLETED'
`)

    const invoiceEditRes = await pool
      .request()
      .input('SourceFileDate', mssql.Date, parsedDate.date)
      .input('DepotCode', mssql.NVarChar(32), depotCode).query(`
SELECT TOP 5000
  e.ChangedAt,
  e.ChangedBy,
  e.EntityKey AS InvoiceCode,
  e.FromJson,
  e.ToJson,
  i.position_code AS PositionCode,
  cu.registered_name AS CustomerName,
  r.RepresentativeName
FROM dbo.AllocationEdits e
JOIN dist2k.FACT_INVOICE i ON i.invoice_code = e.EntityKey
LEFT JOIN dist2k.DIM_CUSTOMER cu ON cu.customer_code = i.customer_code
LEFT JOIN dbo.PositionRepresentativeMap r ON r.PositionCode = i.position_code
WHERE e.EntityType = 'invoice'
  AND i.source_file_date = @SourceFileDate
  AND i.source_depot_code = @DepotCode
ORDER BY e.ChangedAt DESC
`)

    const paymentEditRes = await pool
      .request()
      .input('SourceFileDate', mssql.Date, parsedDate.date)
      .input('DepotCode', mssql.NVarChar(32), depotCode).query(`
SELECT TOP 5000
  e.ChangedAt,
  e.ChangedBy,
  e.EntityKey AS PaymentKey,
  e.FromJson,
  e.ToJson,
  c.position_code AS PositionCode,
  c.invoice_code AS InvoiceCode,
  cu.registered_name AS CustomerName,
  r.RepresentativeName
FROM dbo.AllocationEdits e
JOIN dist2k.FACT_COLLECTION c ON c.collection_code = e.EntityKey
LEFT JOIN dist2k.DIM_CUSTOMER cu ON cu.customer_code = c.customer_code
LEFT JOIN dbo.PositionRepresentativeMap r ON r.PositionCode = c.position_code
WHERE e.EntityType = 'payment'
  AND c.source_file_date = @SourceFileDate
  AND c.source_depot_code = @DepotCode
ORDER BY e.ChangedAt DESC
`)

    const bankTotals = new Map<string, { bankName: string; totalAmount: number; recordCount: number }>()
    const cashByPositionMap = new Map<
      string,
      {
        positionCode: string
        representativeName: string
        denominationTotals: Record<string, number>
        totalCash: number
      }
    >()
    const cashOverallMap = new Map<string, number>()
    const adjustmentRows: Array<{
      positionCode: string
      representativeName: string
      type: string
      cari: string
      description: string
      amount: number
      updatedAt?: string
      updatedBy?: string
    }> = []
    const denoms = ['200', '100', '50', '20', '10', '5', '1']
    // Saklanan ayrıntısı bozuk hesaplar; rapor eksik kalır, sessizce doğruymuş gibi görünmesin.
    const okunamayan = new Set<string>()

    for (const row of mutabakatRes.recordset ?? []) {
      if (row.DekontlarJson && !Array.isArray(jsonCoz(row.DekontlarJson))) okunamayan.add(String(row.PositionCode ?? '').trim())
      // Banka toplamı dekontlardan gelir; bir hesapta aynı bankaya birden çok yatırma tek hesap sayılır.
      const hesaptaki = new Set<string>()
      for (const d of dekontlariOku(row)) {
        const bankName = d.banka || '-'
        const prev = bankTotals.get(bankName) ?? { bankName, totalAmount: 0, recordCount: 0 }
        prev.totalAmount += d.tutar
        if (!hesaptaki.has(bankName)) prev.recordCount += 1
        hesaptaki.add(bankName)
        bankTotals.set(bankName, prev)
      }

      const positionCode = String(row.PositionCode ?? '').trim()
      const representativeName = String(row.RepresentativeName ?? '').trim() || '-'
      const key = `${positionCode}|${representativeName}`
      const pos = cashByPositionMap.get(key) ?? {
        positionCode,
        representativeName,
        denominationTotals: { '200': 0, '100': 0, '50': 0, '20': 0, '10': 0, '5': 0, '1': 0 },
        totalCash: 0,
      }
      let banknoteCounts: Record<string, unknown> = {}
      if (row.CashJson) {
        const sayim = jsonCoz(row.CashJson) as { banknoteCounts?: Record<string, unknown> } | undefined
        if (!sayim || typeof sayim !== 'object') okunamayan.add(positionCode)
        else if (sayim.banknoteCounts && typeof sayim.banknoteCounts === 'object') banknoteCounts = sayim.banknoteCounts
      }
      for (const d of denoms) {
        const entered = Number(banknoteCounts[d] ?? 0) || 0
        if (entered <= 0) continue
        const lineTotal = d === '1' ? entered : Number(d) * entered
        pos.denominationTotals[d] = (pos.denominationTotals[d] ?? 0) + lineTotal
        pos.totalCash += lineTotal
        cashOverallMap.set(d, (cashOverallMap.get(d) ?? 0) + lineTotal)
      }
      cashByPositionMap.set(key, pos)

      let adjustments: Array<{
        type?: unknown
        description?: unknown
        amount?: unknown
        cariKod?: unknown
        cariAd?: unknown
      }> = []
      if (row.AdjustmentsJson) {
        const l = jsonCoz(row.AdjustmentsJson)
        if (Array.isArray(l)) adjustments = l
        else okunamayan.add(positionCode)
      }
      for (const a of adjustments) {
        const amount = Number(a?.amount ?? 0) || 0
        if (amount === 0) continue
        adjustmentRows.push({
          positionCode,
          representativeName,
          type: String(a?.type ?? ''),
          cari: `${a?.cariKod ?? ''} ${a?.cariAd ?? ''}`.trim(),
          description: String(a?.description ?? '').trim(),
          amount,
          updatedAt: row.UpdatedAt ? new Date(row.UpdatedAt).toISOString() : undefined,
          updatedBy: row.UpdatedBy ? String(row.UpdatedBy) : undefined,
        })
      }
    }

    const bankTotalsRows = Array.from(bankTotals.values()).sort((a, b) => b.totalAmount - a.totalAmount)
    const totalBankDeposit = bankTotalsRows.reduce((s, x) => s + x.totalAmount, 0)
    const cashByPositionRows = Array.from(cashByPositionMap.values()).sort((a, b) => {
      const repCmp = a.representativeName.localeCompare(b.representativeName, 'tr', { sensitivity: 'base' })
      if (repCmp !== 0) return repCmp
      return a.positionCode.localeCompare(b.positionCode, 'tr', { sensitivity: 'base' })
    })
    const cashOverallRows = denoms
      .map((d) => ({ denomination: d, amount: cashOverallMap.get(d) ?? 0 }))
      .filter((x) => x.amount > 0)

    const invoiceAllocationChanges = (invoiceEditRes.recordset ?? []).map((row) => ({
      changedAt: row.ChangedAt ? new Date(row.ChangedAt).toISOString() : undefined,
      changedBy: row.ChangedBy ? String(row.ChangedBy) : undefined,
      positionCode: String(row.PositionCode ?? ''),
      representativeName: String(row.RepresentativeName ?? '').trim() || '-',
      invoiceCode: String(row.InvoiceCode ?? ''),
      customerName: String(row.CustomerName ?? '').trim() || '-',
      fromJson: row.FromJson != null ? String(row.FromJson) : undefined,
      toJson: row.ToJson != null ? String(row.ToJson) : undefined,
    }))

    const paymentAllocationChanges = (paymentEditRes.recordset ?? []).map((row) => ({
      changedAt: row.ChangedAt ? new Date(row.ChangedAt).toISOString() : undefined,
      changedBy: row.ChangedBy ? String(row.ChangedBy) : undefined,
      positionCode: String(row.PositionCode ?? ''),
      representativeName: String(row.RepresentativeName ?? '').trim() || '-',
      paymentKey: String(row.PaymentKey ?? ''),
      invoiceCode: String(row.InvoiceCode ?? ''),
      customerName: String(row.CustomerName ?? '').trim() || '-',
      fromJson: row.FromJson != null ? String(row.FromJson) : undefined,
      toJson: row.ToJson != null ? String(row.ToJson) : undefined,
    }))

    res.json({
      ok: true,
      report: {
        date: parsedDate.date.toISOString().slice(0, 10),
        depotCode,
        satis: await gunSonuSatisi(pool, parsedDate.date, depotCode),
        completedMutabakatCount: (mutabakatRes.recordset ?? []).length,
        okunamayan: [...okunamayan].sort(),
        totalBankDeposit,
        bankTotals: bankTotalsRows,
        cashByPosition: cashByPositionRows,
        cashOverall: cashOverallRows,
        invoiceAllocationChanges,
        paymentAllocationChanges,
        adjustments: adjustmentRows.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))),
      },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

const DUZELTME_HATASI: Record<Exclude<DuzeltmeSonucu, 'tamam'>, [number, string]> = {
  kapali: [409, 'Hesap kapandı, ödeme tipi değiştirilemez'],
  yok: [404, 'Kayıt bulunamadı'],
  yabanci: [403, 'Bu pozisyon size tanımlı değil'],
  onayda: [409, 'Hesap onay bekliyor. Değiştirmek için önce geri çekin.'],
}

function dagilimUcu(tur: 'invoice' | 'payment', alan: 'invoiceCode' | 'paymentKey') {
  app.post(`/api/allocations/${tur}`, async (req, res) => {
    try {
      const userName = String(req.header('x-user') ?? '').trim()
      const kod = String(req.body?.[alan] ?? '').trim()
      const allocations = req.body?.allocations
      if (!userName || !kod || !Array.isArray(allocations)) {
        res.status(400).send('Eksik alan')
        return
      }
      const pool = await getPool()
      await ensureSchema(pool)
      const active = await requireActiveUser(pool, userName)
      if (!active.active) {
        res.status(401).send('Yetkisiz')
        return
      }
      const sonuc = await dagilimYaz(pool, { tur, kod, dagilim: allocations, kullanici: userName, temsilci: res.locals.temsilci as Temsilci | undefined })
      if (sonuc !== 'tamam') {
        const [durum, mesaj] = DUZELTME_HATASI[sonuc]
        res.status(durum).send(mesaj)
        return
      }
      res.json({ ok: true })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
      res.status(500).send(msg)
    }
  })
}
dagilimUcu('invoice', 'invoiceCode')
dagilimUcu('payment', 'paymentKey')

app.get('/api/edits', async (req, res) => {
  try {
    const entityType = String(req.query.type ?? '').trim()
    const entityKey = String(req.query.key ?? '').trim()
    const changedBy = String(req.query.user ?? '').trim()

    const pool = await getPool()
    await ensureSchema(pool)

    const r = await pool
      .request()
      .input('EntityType', mssql.NVarChar(16), entityType || null)
      .input('EntityKey', mssql.NVarChar(300), entityKey || null)
      .input('ChangedBy', mssql.NVarChar(64), changedBy || null)
      .query(
        `
SELECT TOP 500
  Id, EntityType, EntityKey, FromJson, ToJson, ChangedBy, ChangedAt
FROM dbo.AllocationEdits
WHERE (@EntityType IS NULL OR EntityType = @EntityType)
  AND (@EntityKey IS NULL OR EntityKey = @EntityKey)
  AND (@ChangedBy IS NULL OR ChangedBy = @ChangedBy)
ORDER BY Id DESC
`,
      )

    res.json({ ok: true, edits: r.recordset ?? [] })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Bilinmeyen hata'
    res.status(500).send(msg)
  }
})

const netsis = netsisUclari(app, {
  cariVarsayilan: env.cariSqlDatabase,
  cariDene,
  havuz: async () => {
    const pool = await getPool()
    await ensureSchema(pool)
    return pool
  },
  yetkili: async (pool, userName) => {
    const u = await requireActiveUser(pool, userName)
    if (!u.active) return { bak: false, yonet: false }
    const r = await pool.request().input('UserName', mssql.NVarChar(64), userName).query('SELECT CanNetsisAktarim FROM dbo.UserScreenPermissions WHERE UserName = @UserName')
    const izin = r.recordset?.[0]?.CanNetsisAktarim as boolean | null | undefined
    return { bak: izin ?? defaultPermissionsForRole(u.roleCode).canNetsisAktarim, yonet: u.isAdmin }
  },
  tarihOku: (x) => {
    const p = parseQueryDate(x)
    return p.ok ? p.date : null
  },
})

const havuzVeSema = async () => {
  const pool = await getPool()
  await ensureSchema(pool)
  return pool
}
const rolSor = async (pool: mssql.ConnectionPool, userName: string) => {
  const u = await requireActiveUser(pool, userName)
  return u.active ? u.roleCode : null
}
nakitUclari(app, { havuz: havuzVeSema, rol: rolSor })
iptalUclari(app, { havuz: havuzVeSema, rol: rolSor })
faturaKontrolUclari(app, { havuz: havuzVeSema, rol: rolSor })
const YEDEK_SURESI = 30 * 60_000
yedekUclari(app, yedekKapi.durum, {
  veritabani: env.sqlDatabase.trim(),
  klasor: process.env.YEDEK_DIZINI ?? '',
  havuz: havuzVeSema,
  yonetici: requireAdminUser,
  anaAc: async () => {
    const ana = await new mssql.ConnectionPool({
      ...sqlAdresi(env.sqlServer, env.sqlPort),
      user: env.sqlUser,
      password: env.sqlPassword,
      database: 'master',
      requestTimeout: YEDEK_SURESI,
      pool: { max: 1, min: 0 },
      options: sqlSifreleme(env.sqlServer, env.sqlEncrypt, env.sqlTrustServerCertificate),
    }).connect()
    // Yereldeki sürücü süreyi bağlantı ayarından almaz.
    ;(ana as unknown as { config: { requestTimeout: number } }).config.requestTimeout = YEDEK_SURESI
    return ana
  },
  havuzuAc: () => {
    havuzKapali = false
  },
  havuzuKapat: async () => {
    havuzKapali = true
    const eski = poolPromise
    poolPromise = null
    await eski?.then((p) => p.close()).catch(() => undefined)
  },
  yuklemeVar: () => [...importJobs.values()].some((j) => j.status === 'queued' || j.status === 'running'),
  unut: () => activeUserCache.clear(),
  otomatik: process.env.OTOMATIK_YEDEK === 'false' ? null : { ilkMs: Number(process.env.OTOMATIK_YEDEK_ILK_MS) || 2 * 60_000 },
})

const server = http.createServer(app)
server.requestTimeout = env.httpRequestTimeoutMs
server.headersTimeout = env.httpHeadersTimeoutMs
server.keepAliveTimeout = env.httpKeepAliveTimeoutMs

// HOST verilirse yalnızca o adresten dinler (yerelde 127.0.0.1); verilmezse tüm ağdan.
server.listen({ port: env.port, host: process.env.HOST || undefined }, () => {
  process.stdout.write(`API listening on http://localhost:${env.port}\n`)
})

import type { Metadata } from 'next'
import { NoticeSheet } from './NoticeSheet'

export const metadata: Metadata = {
  title: 'Cameras in use',
  robots: { index: false, follow: false },
}

function siteName(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value
  if (!raw) return ''
  const text = raw.replace(/[\u0000-\u001f<>]/g, '').trim()
  return text.slice(0, 80)
}

export default async function RecordingPage({
  searchParams,
}: {
  searchParams: Promise<{ site?: string | string[] }>
}) {
  const params = await searchParams
  return <NoticeSheet site={siteName(params.site)} />
}

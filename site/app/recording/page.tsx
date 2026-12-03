import { Suspense } from 'react'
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

function blankProperty() {
  return <p className="notice-property">Property: ____________________</p>
}

async function SiteName({
  searchParams,
}: {
  searchParams: Promise<{ site?: string | string[] }>
}) {
  const params = await searchParams
  const name = siteName(params.site)
  if (!name) return blankProperty()
  return <p className="notice-property">{name}</p>
}

export default function RecordingPage({
  searchParams,
}: {
  searchParams: Promise<{ site?: string | string[] }>
}) {
  return (
    <NoticeSheet>
      <Suspense fallback={blankProperty()}>
        <SiteName searchParams={searchParams} />
      </Suspense>
    </NoticeSheet>
  )
}

import type { Metadata } from 'next'
import { ForensicReportView } from '@/components/forensic/ForensicReportView'

export const metadata: Metadata = { title: 'Giám định tài chính' }

export default function ForensicPage() {
  return <ForensicReportView />
}

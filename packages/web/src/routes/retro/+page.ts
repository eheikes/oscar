import type { PageLoad } from './$types'
import { getRetroItems } from '#lib/api.js'
import { loadMetadata, settle } from '#lib/loading.js'

const DEFAULT_DAYS = 7
const MS_PER_DAY = 24 * 60 * 60 * 1000

export const load: PageLoad = ({ url }) => {
  const parsedDays = parseInt(url.searchParams.get('days') ?? String(DEFAULT_DAYS), 10)
  const selectedDays = Number.isNaN(parsedDays) || parsedDays <= 0 ? DEFAULT_DAYS : parsedDays
  const selectedType = url.searchParams.get('type') ?? ''
  const selectedLabels = url.searchParams.getAll('label')

  const metadata = loadMetadata()
  const items = settle(getRetroItems({
    since: new Date(Date.now() - selectedDays * MS_PER_DAY).toISOString(),
    type: selectedType !== '' ? selectedType : undefined,
    label: selectedLabels.length > 0 ? selectedLabels : undefined
  }), [], 'Failed to load items')

  return { items, metadata, selectedDays, selectedType, selectedLabels }
}

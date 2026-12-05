import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { JOURNAL_BARS, loadJournal, pastCalls, recordCall, saveJournal, scoreEntries } from '../lib/local/journal'

/** Past calls on this device: `record` saves a call; opening a ticker resolves the calls its bars now cover. */
export function useJournal(ticker) {
  const [entries, setEntries] = useState(() => loadJournal())

  const update = useCallback((fn) => {
    setEntries((prev) => {
      const next = fn(prev)
      if (next !== prev) saveJournal(next)
      return next
    })
  }, [])

  useEffect(() => {
    if (!ticker) return undefined
    let live = true
    api.get(`/api/price/${ticker}/bars`, { params: { limit: JOURNAL_BARS } })
      .then((res) => { if (live) update((prev) => scoreEntries(prev, ticker, res.data || [])) })
      .catch(() => { /* no bars, nothing to score; the journal is a convenience */ })
    return () => { live = false }
  }, [ticker, update])

  const record = useCallback((prediction) => update((prev) => recordCall(prev, prediction)), [update])
  const summary = useMemo(() => pastCalls(entries), [entries])
  return { record, summary }
}

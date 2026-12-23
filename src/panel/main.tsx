// The Git Tasks panel: open pull requests and issues across every Orca project, and one item in detail.
import { createRoot } from 'react-dom/client'
import { TooltipLayer } from '../ui/tooltip'
import { useStore } from '../ui/store'
import { DetailView } from './detail'
import { Lists } from './lists'
import { openItem, start, store } from './state'
import '../ui/ui.css'
import './panel.css'

function Panel() {
  const state = useStore(store)
  const item = openItem(state)
  return (
    <>
      {item ? <DetailView key={item.key} item={item} /> : <Lists />}
      <TooltipLayer />
    </>
  )
}

// The saved view first, so the panel opens where it was left instead of jumping there.
void start().finally(() => createRoot(document.getElementById('app')!).render(<Panel />))

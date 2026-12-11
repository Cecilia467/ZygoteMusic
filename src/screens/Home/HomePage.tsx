import { isSettingPage, type NAV_ID_Type } from '@/config/constant'
import { pages } from './Pages'
import SettingPage from './Views/Setting/Main'

export default function HomePage({ activeId }: { activeId: NAV_ID_Type }) {
  if (isSettingPage(activeId)) return <SettingPage key={activeId} id={activeId} />

  const Page = pages[activeId] ?? pages.nav_search
  return <Page />
}

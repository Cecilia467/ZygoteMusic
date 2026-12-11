import { MY_PAGES, isSettingPage, type NAV_ID_Type } from '@/config/constant'

export function getParentPage(id: NAV_ID_Type): NAV_ID_Type | undefined {
  if (isSettingPage(id)) return 'nav_setting'
  if (MY_PAGES.some(page => page === id)) return 'nav_my'
}

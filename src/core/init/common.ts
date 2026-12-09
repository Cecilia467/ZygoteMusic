import { setBgPic } from '@/core/common'

export default async(_setting: LX.AppSetting) => {
  // Track artwork is displayed by the player, never as an application background.
  setBgPic(null)
}

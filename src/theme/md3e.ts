import {
  Hct,
  SchemeExpressive,
  argbFromHex,
} from '@material/material-color-utilities'
import { materialRolesFromScheme } from './material'

/**
 * MD3E colours come from Google's reference implementation instead of hand-picked hexes.
 *
 * Source: material-foundation/material-color-utilities (Apache-2.0)
 * SchemeExpressive + MaterialDynamicColors, dark mode, standard contrast, baseline M3 seed.
 * The expressive recipe rotates the primary hue away from the seed, so the baseline seed
 * produces the teal / pink / violet palette Google's expressive scheme defines.
 */
export const MD3E_SEED = '#6750A4'

export const createMd3eRoles = (seed: string = MD3E_SEED) => {
  const scheme = new SchemeExpressive(Hct.fromInt(argbFromHex(seed)), true, 0)
  return materialRolesFromScheme(scheme)
}

export const MD3E_ROLES = createMd3eRoles()

/**
 * Material 3 Expressive shape steps used by the app:
 * extra-large = 28dp for cards / popovers, full = 9999dp for pill controls.
 * Values mirror the Material Web shape tokens vendored by jonyfs/material-design.
 */
export const MD3E_SHAPE = {
  card: 28,
  control: 9999,
  popover: 28,
} as const

/**
 * The event's own artwork, bundled with the app so the booth is branded out of the box and works
 * offline. An operator's uploaded logo or background (Logo & words) still takes precedence.
 *
 * - Fuze Festival is the event; its logo leads every screen.
 * - Stanbic IBTC Pension Managers is the sponsor; its lockup sits bottom-right on every screen.
 * - The stage artwork is the in-game background. It already carries both marks (Fuze top-left,
 *   Stanbic bottom-right), so in-game layouts keep those two corners clear and add no logos.
 */
import fuzeWhite from '../assets/brand/fuze-white.png';
import fuzeBlue from '../assets/brand/fuze-blue.png';
import stanbic from '../assets/brand/stanbic-ibtc.png';
import stage from '../assets/brand/fuze-stage.jpg';

export const BRAND = {
  eventName: 'Fuze Festival',
  sponsorName: 'Stanbic IBTC Pension Managers',
  logoOnDark: fuzeWhite,
  logoOnLight: fuzeBlue,
  sponsorLogo: stanbic,
  stage,
} as const;

/** The event logo for a background of the given tone. */
export function eventLogo(mode: 'light' | 'dark' = 'dark'): string {
  return mode === 'light' ? BRAND.logoOnLight : BRAND.logoOnDark;
}

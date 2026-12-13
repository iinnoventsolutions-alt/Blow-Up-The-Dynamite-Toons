import {BUILD_LABEL,PRODUCT_NAME} from './build-info';
import {useEffect, useState} from 'react';
// Browser-only sessions retain the existing sessionStorage behavior.
const browserShouldShow = (() => {
 if (window.desktop) return false;
 try {
  const key = 'iinnovent.splash-shown';
  if (sessionStorage.getItem(key) === '1') return false;
  sessionStorage.setItem(key, '1');
 } catch { /* Storage disabled: preserve the normal startup splash. */ }
 return true;
})();
// One request per renderer document, including React effect remounts.
let desktopClaim: Promise<boolean> | undefined;
function claimDesktopSplash(): Promise<boolean> {
 if (!desktopClaim) {
  desktopClaim = Promise.resolve()
   .then(() => window.desktop?.claimStartupSplash())
   .then(result => result?.ok === true && result.value === true)
   .catch(() => false);
 }
 return desktopClaim;
}
export default function StartupSplash(){
 const [shouldShow, setShouldShow] = useState(browserShouldShow);
 useEffect(() => {
  if (!window.desktop) return;
  let active = true;
  void claimDesktopSplash().then(allowed => {
   if (active) setShouldShow(allowed);
  });
  return () => { active = false; };
 }, []);
 if (!shouldShow) return null;
 return <div className="startup-splash" aria-hidden="true"><div className="startup-splash-card"><img src="./innovent-icon.png" alt=""/><div className="startup-splash-name">{PRODUCT_NAME}</div><div className="startup-splash-tagline">Draw it. Arrange it. Bring it to life.</div><div className="startup-splash-version">{BUILD_LABEL}</div></div></div>;
}

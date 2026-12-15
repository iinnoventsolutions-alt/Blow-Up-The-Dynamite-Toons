'use strict';

// Application-process lifetime, independent of renderer/window lifetime.
function createSplashSession() {
  let available = true;
  return Object.freeze({
    claim() {
      if (!available) return false;
      available = false;
      return true;
    }
  });
}

module.exports = { createSplashSession };

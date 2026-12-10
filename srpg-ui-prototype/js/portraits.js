window.SRPGPortraits = (function () {
  const FACES_LEFT = {
    kyle: true,
    liya: true,
    hilde: true,
    seran: true,
    elwin: false,
    morgan: true,
    enemy_axe: true,
    enemy_lancer: true,
    boss_general: true
  };

  function shouldFlipForSide(key, side) {
    const facesLeft = FACES_LEFT[key] !== false;
    return side === "left" ? facesLeft : !facesLeft;
  }

  function renderAvatar(key, size = 48) {
    const safeKey = key in FACES_LEFT ? key : "kyle";
    return `<img src="../game/srpg-ui-prototype/assets/portraits/${safeKey}_head.png" style="width:${size}px;height:${size}px;object-fit:cover;display:block;" alt="" />`;
  }

  function renderBust(key, size = 260) {
    const safeKey = key in FACES_LEFT ? key : "kyle";
    return `<img src="../game/srpg-ui-prototype/assets/portraits/${safeKey}_bust.png" style="height:${size}px;width:auto;max-width:none;object-fit:contain;object-position:bottom center;display:block;" alt="" />`;
  }

  function renderSVG(key, size = 100) {
    return size >= 110 ? renderBust(key, size + 30) : renderAvatar(key, size);
  }

  return { renderAvatar, renderBust, renderSVG, shouldFlipForSide };
})();

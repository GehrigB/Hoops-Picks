/* Slip math only: no page, no network, so tools/check_slip.html can test every rule here by itself.
   Odds are American numbers (-110, +150). Money is rounded to cents. */
(function (root) {
  "use strict";
  const cents = x => Math.round((x + Number.EPSILON) * 100) / 100;

  // "+105", "-110", "EVEN", "OFF", 105 -> a number, or null when there is no price
  function parseOdds(v) {
    if (v == null) return null;
    const s = String(v).trim().toUpperCase().replace(/[\u2212\u2013]/g, "-");
    if (s === "EVEN" || s === "EV") return 100;
    const n = /^[+-]?\d+(\.\d+)?$/.test(s) ? parseFloat(s) : NaN;
    return isFinite(n) && Math.abs(n) >= 100 ? n : null;
  }
  // "o231.5", "u47", "-5.5", "PK" -> a number, or null
  function parseLine(v) {
    if (v == null) return null;
    const s = String(v).trim().toUpperCase().replace(/[\u2212\u2013]/g, "-").replace(/^[OU]/, "");
    if (s === "PK" || s === "EVEN") return 0;
    return /^[+-]?\d*\.?\d+$/.test(s) ? parseFloat(s) : null;
  }
  const toDecimal = am => (am > 0 ? 1 + am / 100 : 1 + 100 / -am);
  const toAmerican = d => (d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1)));
  const implied = am => 1 / toDecimal(am);
  const profit = (stake, am) => cents(stake * (toDecimal(am) - 1));

  // chances with the book's margin taken out, in the order given
  function noVig(list) {
    const p = list.map(implied), s = p.reduce((a, b) => a + b, 0);
    return p.map(x => x / s);
  }
  // legs: [american]. Returns the combined price and what a stake wins
  function parlay(legs, stake) {
    const dec = legs.reduce((d, am) => d * toDecimal(am), 1);
    return { decimal: dec, american: legs.length ? toAmerican(dec) : null, profit: cents(stake * (dec - 1)) };
  }
  // one pick against a final score {a, h}: "W", "L" or "P" (push, stake back); null when it cannot be graded from the score
  function gradeLeg(leg, f) {
    if (!f || !isFinite(f.a) || !isFinite(f.h)) return null;
    const cmp = x => (x > 0 ? "W" : x < 0 ? "L" : "P");
    if (leg.mk === "ml") {
      if (leg.side === "d") return f.a === f.h ? "W" : "L";
      const d = leg.side === "h" ? f.h - f.a : f.a - f.h;
      return d === 0 && leg.three ? "L" : cmp(d);     // three-way soccer price: a draw loses; two-way: stake back
    }
    if (leg.line == null) return null;
    if (leg.mk === "sp") return cmp((leg.side === "h" ? f.h - f.a : f.a - f.h) + leg.line);
    if (leg.mk === "to") return cmp(leg.side === "o" ? f.a + f.h - leg.line : leg.line - f.a - f.h);
    return null;
  }
  // a whole ticket from its legs' results: any loss loses; pushed legs drop out; still open while a leg is open
  function settle(ticket) {
    const r = ticket.legs.map(l => l.res);
    if (r.includes("L")) return { status: "L", net: -ticket.stake };
    if (r.some(x => !x)) return { status: "open", net: 0 };
    const won = ticket.legs.filter(l => l.res === "W");
    if (!won.length) return { status: "P", net: 0 };
    return { status: "W", net: parlay(won.map(l => l.odds), ticket.stake).profit };
  }
  root.HPOdds = { cents, parseOdds, parseLine, toDecimal, toAmerican, implied, profit, noVig, parlay, gradeLeg, settle };
})(window);

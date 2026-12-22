const ads = String.raw`
||ads.test^
@@||ads.test/allowed.js$script
||tracker.test^$third-party
/banner-ad-$image
/^https?:\/\/cdn\.test\/[0-9]{6}\.js$/$script
||cdn.test/pixel.js$script,redirect=noopjs
||cdn.test/video.mp4$media,redirect=noopmp4-1s
||shop.test^$removeparam=utm_source
||strict.test^$csp=script-src 'self'
||important.test^$important
@@||important.test^
||pop.test^$popup
||under.test^$popup,third-party
@@||pop.test/ok^$popup
##.ad-box
##.ad-box-late
##div[data-ad]
###ad-top
quiet.test#@#.ad-box
@@||nohide.test^$generichide
nohide.test##.still
shop.test##.promo
shop.*##.promo-entity
~shop.test##.elsewhere
shop.test##.card:has(.sponsored)
shop.test##.item:has-text(Реклама)
shop.test##.deep-mark:upward(2)
shop.test##body:style(overflow: auto !important)
shop.test##.gone:remove()
shop.test##.attr:remove-attr(onclick)
shop.test##.cls:remove-class(locked)
shop.test##:matches-path(/^\/only/) .only-here
shop.test##.css:matches-css(position: fixed)
shop.test##+js(set-constant, adsOn, false)
shop.test##+js(abort-on-property-read, badAd)
shop.test##+js(no-setTimeout-if, showAd)
shop.test##+js(set-cookie, consent, true)
shop.test##+js(remove-class, lock, body)
calm.shop.test#@#+js(set-constant, adsOn, false)
frame.test##.framed
frame.test##+js(set-constant, inFrame, false)
`;

const privacy = `
||metrics.test^
`;

const regional = `
##.reklama
`;

const malware = `
||danger.test^$document
||danger-all.test^
`;

const cookies = `
##.cookie-wall
shop.test##.cookie-own
`;

const annoyances = `
##.newsletter
`;

export const LISTS = Object.entries({ ads, privacy, regional, malware, cookies, annoyances }).map(([id, text]) => ({
  id,
  text,
  enabled: !["cookies", "annoyances"].includes(id),
}));

export const NEWER = LISTS.map(list => {
  if (list.id === "ads") {
    return { ...list, text: `${list.text.replace("||tracker.test^$third-party\n", "").replace("shop.test##.promo\n", "")}
||fresh.test^
/^https?:\\/\\/cdn\\.test\\/fresh[0-9]+\\.js$/$script
##.fresh-box
shop.test##.fresh-promo
shop.test##.fresh-item:has-text(Новая)
shop.test##+js(set-local-storage-item, freshKey, true)
||fresh-pop.test^$popup
` };
  }
  return list.id === "malware" ? { ...list, text: `${list.text}\n||fresh-danger.test^$document\n` } : list;
});

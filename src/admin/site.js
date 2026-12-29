import { DEFAULT_SITE, resolveSiteByHost, SITE_HOSTS, siteList, siteOrigin } from '../shared/sites.js';

export const adminSites = siteList().filter(site => !site.aggregate);
const hostSite = resolveSiteByHost(location.hostname);
const selected = new URL(location.href).searchParams.get('site');
export const adminSite = adminSites.find(site => site.key === selected)
  || adminSites.find(site => site.key === (hostSite.aggregate ? DEFAULT_SITE : hostSite.key));

export const frontPage = SITE_HOSTS.has(location.hostname) ? siteOrigin(adminSite) : '/';

export function switchSite(key) {
  if (!adminSites.some(site => site.key === key) || key === adminSite.key) return;
  const url = new URL(location.href);
  url.searchParams.set('site', key);
  location.assign(url.href);
}

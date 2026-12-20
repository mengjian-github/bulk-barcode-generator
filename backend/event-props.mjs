export function versionProps(version) {
  return typeof version === 'string' && /^ver_[a-zA-Z0-9_.-]{1,124}$/.test(version)
    ? { site_version_id: version } : {};
}

export function browserProps(name, props) {
  const safe = versionProps(props.site_version_id);
  if (name === 'page_view' && props.entrance === true) safe.entrance = true;
  for (const key of ['tier','plan','operation','capability','reason','where','moment','offer','retry']) {
    if (['string','number','boolean'].includes(typeof props[key])) safe[key] = String(props[key]).slice(0,120);
  }
  return safe;
}

export function optedOut(request) {
  return request.headers.get('Sec-GPC') === '1' || request.headers.get('DNT') === '1';
}

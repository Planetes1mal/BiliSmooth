export const readUrl = value => typeof value === 'string' ? value : value?.href || value?.url || '';
export const textual = type => typeof type === 'string' && /json|text/i.test(type);
export const relevant = value => /\/x\/player|\/pgc\/player|playurl|getRoomPlayInfo|bilivideo/i.test(value || '');
export const signalText = value => typeof value === 'string' && /bilivideo|upgcxcode|mcdn|akamaized|mountaintoys|nexusedgeio|szbdyd|ahdohpiechei/i.test(value);

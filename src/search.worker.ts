import './polyfill';
import {find, type Job} from './search';

onmessage = ({data}: MessageEvent<{job: Job; from: number; count: number}>) =>
  postMessage({from: data.from, count: data.count, found: find(data.job, data.from, data.count)});

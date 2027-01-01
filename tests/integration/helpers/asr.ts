/**
 * The speech engine as the tests run it: the spidy-asr.exe built by `npm run native` (resources/bin) and the model folder
 * shipped in the repository (resources/models/tinyasr). The owner's local recordings are read from the separate STT
 * workspace; they are evaluation data only and are never copied into this repository.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { engineAt } from '../../../src/main/spidy/voice';

export const ASR = engineAt(resolve('resources'));
export const asrBuilt = () => existsSync(ASR.exe) && existsSync(join(ASR.models, 'manifest.json'));
/** The owner's recordings (read only). */
export const DATASET = process.env.SPIDY_DATASET ?? 'C:\\SPIDY-STT\\dataset';
export const LIVE_TESTS = join(DATASET, 'audio', 'live_tests');

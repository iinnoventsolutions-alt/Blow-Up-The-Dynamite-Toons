import type { Project } from './model';
export const SCHEMA_VERSION: number;
export const MAX_PROJECT_BYTES: number;
export function validateProject(value: unknown): Project;
export function parseProject(text: string): Project;
export function serializeProject(value: Project): string;
export function serializeArtworkProject(value: Project, onPhase?: (label: string, milliseconds: number) => void): string;

export const MAX_AUDIO_INPUT_BYTES: number;
export const MAX_IMAGE_PIXELS: number;
export function embeddedAudioPayload(source: unknown): string;
export function inspectEmbeddedImage(source: unknown): {width:number;height:number};

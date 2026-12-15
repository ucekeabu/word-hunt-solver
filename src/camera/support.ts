/** getUserMedia needs a secure context (https or localhost) and a browser that has it. */
export const cameraSupported = (): boolean =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

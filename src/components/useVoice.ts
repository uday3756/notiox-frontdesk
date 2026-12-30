import { useCallback, useEffect, useRef, useState } from 'react'
import { fileToBase64 } from '~/lib/file-base64'
import { getAccessToken } from '~/lib/session'
import { recordingToWav } from '~/lib/voice-wav'
import { transcribeVoice } from '~/server/voice'

/** Longer than this is too big to send as plain sound. */
const MAX_SECONDS = 90
/** Loudest moment below this is a silent room or a muted microphone. */
const QUIET = 0.015

type State = 'idle' | 'starting' | 'listening' | 'writing'

function problem(e: unknown) {
  const name = e instanceof DOMException ? e.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The microphone is blocked for this site. Allow it in your browser’s settings, or type instead.'
  }
  if (name === 'NotFoundError') return 'I could not find a microphone. You can type instead.'
  if (name) return 'The microphone did not start. Close other apps that use it and try again.'
  return e instanceof Error ? e.message : 'I could not hear that. Try again, or type it.'
}

/** Records speech and hands back text. Nothing is sent to the assistant until the owner presses Send. */
export function useVoice(onText: (text: string) => void) {
  const [state, setState] = useState<State>('idle')
  const [seconds, setSeconds] = useState(0)
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const current = useRef<{ stop: (keep: boolean) => void } | null>(null)
  const say = useRef(onText)
  say.current = onText

  const start = useCallback(async () => {
    if (current.current) return
    setError(null)
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot record. You can type instead.')
      return
    }
    let cancelled = false
    current.current = {
      stop: () => {
        cancelled = true
      },
    }
    setState('starting')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch (e) {
      current.current = null
      setState('idle')
      if (!cancelled) setError(problem(e))
      return
    }
    const release = () => stream.getTracks().forEach((track) => track.stop())
    if (cancelled) {
      release()
      current.current = null
      setState('idle')
      return
    }

    let recorder: MediaRecorder
    let audio: AudioContext
    try {
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t))
      recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32_000 })
      audio = new AudioContext()
    } catch (e) {
      release()
      current.current = null
      setState('idle')
      setError(problem(e))
      return
    }
    const analyser = audio.createAnalyser()
    audio.createMediaStreamSource(stream).connect(analyser)
    const wave = new Float32Array(analyser.fftSize)
    const parts: Blob[] = []
    const began = Date.now()
    let loudest = 0
    let measured = false
    let keep = false

    const timer = window.setInterval(() => {
      if (audio.state === 'running') {
        analyser.getFloatTimeDomainData(wave)
        const peak = wave.reduce((max, v) => Math.max(max, Math.abs(v)), 0)
        measured = true
        loudest = Math.max(loudest, peak)
        setLevel(Math.min(1, peak * 3))
      }
      const passed = Math.floor((Date.now() - began) / 1000)
      setSeconds(passed)
      if (passed >= MAX_SECONDS) finish(true)
    }, 100)

    const finish = (wanted: boolean) => {
      if (recorder.state === 'inactive') return
      keep = wanted
      recorder.stop()
    }
    recorder.ondataavailable = (e) => e.data.size && parts.push(e.data)
    recorder.onstop = async () => {
      window.clearInterval(timer)
      release()
      void audio.close()
      setLevel(0)
      try {
        if (!keep) return
        if (!parts.length || (measured && loudest < QUIET)) throw new Error('I did not hear anything. Try again, a little closer.')
        setState('writing')
        const wav = await recordingToWav(new Blob(parts, { type: recorder.mimeType || parts[0]!.type })).catch(() => {
          throw new Error('I could not hear that. Try again, or type it.')
        })
        const data = await fileToBase64(wav)
        const accessToken = (await getAccessToken()) || undefined
        const { text } = await transcribeVoice({ data: { accessToken, data } })
        if (cancelled) return
        if (!text) throw new Error('I did not catch any words. Try again, or type it.')
        say.current(text)
      } catch (e) {
        if (!cancelled) setError(problem(e))
      } finally {
        current.current = null
        setState('idle')
      }
    }
    // Something else took the microphone, such as a phone call.
    stream.getTracks().forEach((track) => track.addEventListener('ended', () => finish(true)))
    current.current = {
      stop: (wanted) => {
        if (!wanted) cancelled = true
        finish(wanted)
      },
    }
    setSeconds(0)
    recorder.start(1000)
    setState('listening')
  }, [])

  const done = useCallback(() => current.current?.stop(true), [])
  const cancel = useCallback(() => current.current?.stop(false), [])
  // Closing the panel or leaving the page always lets go of the microphone.
  useEffect(() => cancel, [cancel])

  return { state, seconds, level, error, start, done, cancel, clearError: useCallback(() => setError(null), []) }
}

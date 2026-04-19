import React, { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { 
  Upload, 
  Play, 
  Square, 
  Volume2, 
  FileText, 
  AudioLines, 
  Settings2, 
  Loader2,
  Download,
  Trash2,
  ChevronRight,
  Mic,
  Plus,
  Languages
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { 
  Dialog, 
  DialogContent, 
  DialogDescription, 
  DialogHeader, 
  DialogTitle, 
  DialogTrigger,
  DialogFooter
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { extractTextFromDocument, transcribeAudio, generateSpeech } from "../lib/gemini";

type ApiError = Error & {
  code?: string;
  status?: number;
  retryable?: boolean;
};

const VOICES = [
  { id: "Sulafat", name: "Sulafat (Warm)" },
  { id: "Achird", name: "Achird (Friendly)" },
  { id: "Despina", name: "Despina (Smooth)" },
  { id: "Enceladus", name: "Enceladus (Breathy)" },
  { id: "Kore", name: "Kore (Balanced)" },
  { id: "Puck", name: "Puck (Upbeat)" },
  { id: "Charon", name: "Charon (Deep)" },
  { id: "Zephyr", name: "Zephyr (Bright)" },
];

export default function VoiceReader() {
  const [text, setText] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [selectedVoice, setSelectedVoice] = useState("Sulafat");
  const [speed, setSpeed] = useState(1.0);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [progress, setProgress] = useState(0);
  const [pronunciations, setPronunciations] = useState<{ original: string; replacement: string }[]>([]);
  const [newRule, setNewRule] = useState({ original: "", replacement: "" });
  const [currentChunkIndex, setCurrentChunkIndex] = useState(0);
  const [totalChunks, setTotalChunks] = useState(0);
  const [currentPlaybackTime, setCurrentPlaybackTime] = useState(0);
  const [documentHash, setDocumentHash] = useState("");
  
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const speechUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const playbackQueueRef = useRef<AudioBuffer[]>([]);
  const accumulatedBuffersRef = useRef<AudioBuffer[]>([]);
  const isPlayingRef = useRef(false);
  const isGeneratingRef = useRef(false);
  const chunksRef = useRef<string[]>([]);
  const playbackStartTimeRef = useRef<number>(0);

  useEffect(() => {
    if (sourceNodeRef.current) {
      sourceNodeRef.current.playbackRate.value = speed;
    }
  }, [speed]);

  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, []);

  const getErrorMessage = (error: unknown, fallback: string) => {
    if (!(error instanceof Error)) {
      return fallback;
    }

    const message = error.message.replace(/\s+/g, " ").trim();
    if (!message) {
      return fallback;
    }

    if ((error as ApiError).status === 429 || /quota|rate limit|resource exhausted/i.test(message)) {
      return "Speech quota is exhausted right now. Please try again later.";
    }

    return message;
  };

  const finishPlayback = () => {
    isPlayingRef.current = false;
    isGeneratingRef.current = false;
    playbackQueueRef.current = [];
    sourceNodeRef.current = null;
    speechUtteranceRef.current = null;
    setIsPlaying(false);
    setIsProcessing(false);
  };

  const startBrowserSpeech = (input: string) => {
    if (!("speechSynthesis" in window)) {
      return false;
    }

    const utterance = new SpeechSynthesisUtterance(input);
    utterance.rate = Math.max(0.5, Math.min(2, speed));
    utterance.onend = () => {
      setProgress(100);
      finishPlayback();
    };
    utterance.onerror = () => {
      finishPlayback();
      toast.error("Browser speech playback failed.");
    };

    speechUtteranceRef.current = utterance;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    setAudioBuffer(null);
    setIsProcessing(false);
    setIsPlaying(true);
    return true;
  };

  const addPronunciationRule = () => {
    if (!newRule.original.trim() || !newRule.replacement.trim()) {
      toast.error("Both fields are required.");
      return;
    }
    setPronunciations([...pronunciations, { ...newRule }]);
    setNewRule({ original: "", replacement: "" });
    toast.success("Pronunciation rule added.");
  };

  const removePronunciationRule = (index: number) => {
    setPronunciations(pronunciations.filter((_, i) => i !== index));
    toast.success("Rule removed.");
  };

  const applyPronunciations = (input: string) => {
    let processedText = input;
    pronunciations.forEach(rule => {
      if (rule.original.trim() && rule.replacement.trim()) {
        const escaped = rule.original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`\\b${escaped}\\b`, 'gi');
        processedText = processedText.replace(regex, rule.replacement);
      }
    });
    return processedText;
  };

  const getSimpleHash = (str: string) => {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32bit integer
    }
    return Math.abs(hash).toString(36);
  };

  const loadProgressFromStorage = (hash: string) => {
    try {
      const stored = localStorage.getItem(`fluent-progress-${hash}`);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch (e) {
      console.error("Failed to load progress:", e);
    }
    return null;
  };

  const saveProgressToStorage = (hash: string, chunkIndex: number, totalChunks: number) => {
    try {
      localStorage.setItem(`fluent-progress-${hash}`, JSON.stringify({
        chunkIndex,
        totalChunks,
        timestamp: Date.now(),
      }));
    } catch (e) {
      console.error("Failed to save progress:", e);
    }
  };

  const splitIntoChunks = (input: string) => {
    const paragraphs = input.split(/\n\n+/);
    const chunks: string[] = [];
    let currentChunk = "";

    const getTargetLength = (index: number) => (index === 0 ? 180 : 520);

    for (const paragraph of paragraphs) {
      const sentences = paragraph.match(/[^.!?]*[.!?]+|[^.!?]+$/g) || [];

      for (let sentence of sentences) {
        sentence = sentence.trim();
        if (!sentence) continue;

        const separator = currentChunk.length > 0 ? " " : "";
        const candidate = `${currentChunk}${separator}${sentence}`.trim();
        const targetLength = getTargetLength(chunks.length);

        if (currentChunk.length > 0 && candidate.length > targetLength) {
          chunks.push(currentChunk.trim());
          currentChunk = sentence;
          continue;
        }

        currentChunk = candidate;
      }

      if (currentChunk.length > 0) {
        currentChunk += "\n";
      }
    }

    if (currentChunk.trim()) {
      chunks.push(currentChunk.trim());
    }

    return chunks.filter((chunk) => chunk.trim().length > 0);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, type: 'doc' | 'audio') => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsProcessing(true);
    try {
      let extractedText = "";
      if (type === 'doc') {
        extractedText = await extractTextFromDocument(file);
        toast.success("Document text extracted successfully");
      } else {
        extractedText = await transcribeAudio(file);
        toast.success("Audio transcribed successfully");
      }
      setText(prev => prev ? prev + "\n\n" + extractedText : extractedText);
    } catch (error) {
      console.error(error);
      toast.error(getErrorMessage(error, "Failed to process file. Please try again."));
    } finally {
      setIsProcessing(false);
    }
  };

  const playAudio = async () => {
    if (!text.trim()) {
      toast.error("Please enter or upload some text first.");
      return;
    }

    if (isPlaying) {
      stopAudio();
      return;
    }

    setIsPlaying(true);
    isPlayingRef.current = true;
    isGeneratingRef.current = true;
    playbackQueueRef.current = [];
    accumulatedBuffersRef.current = [];
    
    const processedText = applyPronunciations(text);
    const chunks = splitIntoChunks(processedText);
    const hash = getSimpleHash(processedText);
    const savedProgress = loadProgressFromStorage(hash);
    
    setDocumentHash(hash);
    chunksRef.current = chunks;
    setTotalChunks(chunks.length);
    
    // Resume from saved position if available and same document
    const startIndex = savedProgress ? Math.min(savedProgress.chunkIndex + 1, chunks.length - 1) : 0;
    setCurrentChunkIndex(startIndex);
    
    if (!audioContextRef.current) {
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    }

    // Process chunks and start playback
    playbackStartTimeRef.current = Date.now();
    setIsProcessing(true);
    processChunks(chunks, startIndex, hash, processedText);
  };

  const generateSpeechWithRetry = async (text: string, voice: string, retries = 3): Promise<string> => {
    for (let i = 0; i < retries; i++) {
      try {
        return await generateSpeech(text, voice);
      } catch (error) {
        const retryable = (error as ApiError)?.retryable !== false;
        if (i === retries - 1 || !retryable) throw error;
        await new Promise(resolve => setTimeout(resolve, 1500 * Math.pow(2, i)));
      }
    }
    throw new Error("Failed after retries");
  };

  const processChunks = async (
    chunks: string[],
    startIndex: number = 0,
    hash: string = documentHash,
    fallbackText: string,
  ) => {
    let allPcmData: Uint8Array[] = [];

    for (let i = startIndex; i < chunks.length; i++) {
      if (!isPlayingRef.current) break;

      // Throttle generating chunks to avoid rate limits
      while (playbackQueueRef.current.length >= 3 && isPlayingRef.current) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }

      if (!isPlayingRef.current) break;

      try {
        const base64Audio = await generateSpeechWithRetry(chunks[i], selectedVoice);
        const audioData = base64ToUint8Array(base64Audio);
        allPcmData.push(audioData);
        
        const buffer = await decodeRawPcm(audioData);
        playbackQueueRef.current.push(buffer);
        accumulatedBuffersRef.current.push(buffer);
        
        setCurrentChunkIndex(i);
        setProgress(Math.round(((i + 1) / chunks.length) * 100));
        saveProgressToStorage(hash, i, chunks.length);

        // If this is the first chunk, start playing immediately and stop the main loader
        if (i === startIndex) {
          setIsProcessing(false);
          startQueuePlayback();
        }
      } catch (error) {
        console.error("Chunk processing error:", error);
        const message = getErrorMessage(
          error,
          "Failed to generate speech audio. Please try again.",
        );
        const retryable = (error as ApiError)?.retryable !== false;

        if (i === startIndex) {
          isGeneratingRef.current = false;
          if (startBrowserSpeech(fallbackText)) {
            toast.error(`${message} Using browser voice instead.`);
            return;
          }
          finishPlayback();
          toast.error(message);
          break;
        }

        if (!retryable) {
          isGeneratingRef.current = false;
          setIsProcessing(false);
          toast.error(`${message} Playback will stop after the buffered audio finishes.`);
          break;
        }

        toast.error(`Part ${i + 1} failed. Skipping ahead.`);
      }
    }

    isGeneratingRef.current = false;

    if (isPlayingRef.current && allPcmData.length > 0) {
      // Build full audio buffer for download
      const totalLength = allPcmData.reduce((acc, curr) => acc + curr.length, 0);
      const combined = new Uint8Array(totalLength);
      let offset = 0;
      for (const data of allPcmData) {
        combined.set(data, offset);
        offset += data.length;
      }
      try {
        const fullBuffer = await decodeRawPcm(combined);
        setAudioBuffer(fullBuffer);
        toast.success("Audio ready for download!");
      } catch (e) {
        console.error("Failed to create full buffer", e);
      }
    }
    
    // In case there was only 1 chunk that instantly processed
    setIsProcessing(false);

    if (!sourceNodeRef.current && playbackQueueRef.current.length === 0) {
      finishPlayback();
    }
  };

  const decodeRawPcm = async (audioData: Uint8Array): Promise<AudioBuffer> => {
    if (!audioContextRef.current) throw new Error("No AudioContext");
    
    const buffer = audioContextRef.current.createBuffer(1, audioData.length / 2, 24000);
    const channelData = buffer.getChannelData(0);
    const view = new DataView(audioData.buffer);
    
    for (let i = 0; i < channelData.length; i++) {
      channelData[i] = view.getInt16(i * 2, true) / 32768;
    }
    return buffer;
  };

  const startQueuePlayback = () => {
    if (!isPlayingRef.current) {
      return;
    }

    if (playbackQueueRef.current.length === 0) {
      if (isGeneratingRef.current) {
        setTimeout(startQueuePlayback, 100);
      } else {
        finishPlayback();
      }
      return;
    }

    const buffer = playbackQueueRef.current.shift()!;
    const source = audioContextRef.current!.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = speed;
    source.connect(audioContextRef.current!.destination);
    
    source.onended = () => {
      sourceNodeRef.current = null;
      if (playbackQueueRef.current.length > 0) {
        startQueuePlayback();
      } else if (isGeneratingRef.current) {
        setTimeout(startQueuePlayback, 50);
      } else {
        finishPlayback();
      }
    };

    source.start(0);
    sourceNodeRef.current = source;
  };

  const stopAudio = () => {
    isGeneratingRef.current = false;
    if (sourceNodeRef.current) {
      sourceNodeRef.current.stop();
      sourceNodeRef.current = null;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    finishPlayback();
  };

  const clearProgress = () => {
    if (documentHash) {
      try {
        localStorage.removeItem(`fluent-progress-${documentHash}`);
      } catch (e) {
        console.error("Failed to clear progress:", e);
      }
    }
    setCurrentChunkIndex(0);
    setProgress(0);
    setCurrentPlaybackTime(0);
  };

  const base64ToUint8Array = (base64: string) => {
    const binaryString = atob(base64);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes;
  };

  const downloadAudio = () => {
    if (!audioBuffer) return;
    
    const wavBlob = audioBufferToWav(audioBuffer);
    const url = URL.createObjectURL(wavBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `reading-${selectedVoice}-${new Date().getTime()}.wav`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const audioBufferToWav = (buffer: AudioBuffer) => {
    const numOfChan = buffer.numberOfChannels;
    const length = buffer.length * numOfChan * 2 + 44;
    const bufferArray = new ArrayBuffer(length);
    const view = new DataView(bufferArray);
    const channels = [];
    let i;
    let sample;
    let offset = 0;
    let pos = 0;

    // write WAVE header
    setUint32(0x46464952); // "RIFF"
    setUint32(length - 8); // file length - 8
    setUint32(0x45564157); // "WAVE"

    setUint32(0x20746d66); // "fmt " chunk
    setUint32(16); // length = 16
    setUint16(1); // PCM (uncompressed)
    setUint16(numOfChan);
    setUint32(buffer.sampleRate);
    setUint32(buffer.sampleRate * 2 * numOfChan); // avg. bytes/sec
    setUint16(numOfChan * 2); // block-align
    setUint16(16); // 16-bit (hardcoded)

    setUint32(0x61746164); // "data" - chunk
    setUint32(length - pos - 4); // chunk length

    // write interleaved data
    for (i = 0; i < buffer.numberOfChannels; i++) {
      channels.push(buffer.getChannelData(i));
    }

    while (pos < length) {
      for (i = 0; i < numOfChan; i++) {
        // interleave channels
        sample = Math.max(-1, Math.min(1, channels[i][offset])); // clamp
        sample = (sample < 0 ? sample * 0x8000 : sample * 0x7fff) | 0; // scale to 16-bit signed int
        view.setInt16(pos, sample, true); // write 16-bit sample
        pos += 2;
      }
      offset++; // next source sample
    }

    return new Blob([bufferArray], { type: "audio/wav" });

    function setUint16(data: number) {
      view.setUint16(pos, data, true);
      pos += 2;
    }

    function setUint32(data: number) {
      view.setUint32(pos, data, true);
      pos += 4;
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white p-4 md:p-8 flex flex-col items-center">
      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-5xl space-y-8"
      >
        {/* Header */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <h1 className="text-4xl font-bold tracking-tighter flex items-center gap-3">
              <Mic className="w-8 h-8 text-blue-500" />
              Fluent Reader AI
            </h1>
            <p className="text-muted-foreground mt-1">Fast-starting text-to-speech with warmer, more natural delivery.</p>
          </div>
          <div className="flex gap-2">
            <Badge variant="outline" className="bg-blue-500/10 text-blue-400 border-blue-500/20 px-3 py-1">
              Smart Voice Engine
            </Badge>
            <Badge variant="outline" className="bg-green-500/10 text-green-400 border-green-500/20 px-3 py-1">
              Auto Fallback
            </Badge>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Left Column: Controls */}
          <div className="lg:col-span-1 space-y-6">
            <Card className="hardware-surface border-none text-white overflow-hidden">
              <CardHeader className="pb-4">
                <CardTitle className="text-sm font-mono uppercase tracking-widest text-muted-foreground flex items-center gap-2">
                  <Settings2 className="w-4 h-4" />
                  Voice Configuration
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <Label className="text-xs uppercase tracking-wider opacity-70">Pronunciation</Label>
                    <Dialog>
                      <DialogTrigger asChild>
                        <Button variant="link" className="text-xs text-blue-400 h-auto p-0">Manage Rules</Button>
                      </DialogTrigger>
                      <DialogContent className="bg-[#151619] border-[#2a2b2e] text-white max-w-2xl">
                        <DialogHeader>
                          <DialogTitle className="flex items-center gap-2">
                            <Languages className="w-5 h-5 text-blue-500" />
                            Pronunciation Dictionary
                          </DialogTitle>
                          <DialogDescription className="text-muted-foreground">
                            Adjust how specific technical terms or names are read by the AI.
                          </DialogDescription>
                        </DialogHeader>
                        
                        <div className="space-y-4 py-4">
                          <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label className="text-xs uppercase opacity-70">Original Word</Label>
                              <Input 
                                placeholder="e.g. SQL" 
                                value={newRule.original}
                                onChange={(e) => setNewRule({ ...newRule, original: e.target.value })}
                                className="bg-[#1a1b1e] border-[#2a2b2e]"
                              />
                            </div>
                            <div className="space-y-2">
                              <Label className="text-xs uppercase opacity-70">Pronounce As</Label>
                              <Input 
                                placeholder="e.g. Sequel" 
                                value={newRule.replacement}
                                onChange={(e) => setNewRule({ ...newRule, replacement: e.target.value })}
                                className="bg-[#1a1b1e] border-[#2a2b2e]"
                              />
                            </div>
                          </div>
                          <Button onClick={addPronunciationRule} className="w-full bg-blue-600 hover:bg-blue-700">
                            <Plus className="w-4 h-4 mr-2" /> Add Rule
                          </Button>

                          <Separator className="bg-[#2a2b2e]" />

                          <ScrollArea className="h-[200px] rounded-md border border-[#2a2b2e]">
                            <Table>
                              <TableHeader className="bg-[#1a1b1e]">
                                <TableRow className="border-[#2a2b2e] hover:bg-transparent">
                                  <TableHead className="text-xs uppercase">Original</TableHead>
                                  <TableHead className="text-xs uppercase">Replacement</TableHead>
                                  <TableHead className="w-[50px]"></TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {pronunciations.length === 0 ? (
                                  <TableRow>
                                    <TableCell colSpan={3} className="text-center text-muted-foreground py-8">
                                      No rules defined yet.
                                    </TableCell>
                                  </TableRow>
                                ) : (
                                  pronunciations.map((rule, i) => (
                                    <TableRow key={i} className="border-[#2a2b2e] hover:bg-white/5">
                                      <TableCell className="font-mono text-sm">{rule.original}</TableCell>
                                      <TableCell className="font-mono text-sm text-blue-400">{rule.replacement}</TableCell>
                                      <TableCell>
                                        <Button 
                                          variant="ghost" 
                                          size="icon" 
                                          className="h-8 w-8 text-red-500 hover:bg-red-500/10"
                                          onClick={() => removePronunciationRule(i)}
                                        >
                                          <Trash2 className="w-4 h-4" />
                                        </Button>
                                      </TableCell>
                                    </TableRow>
                                  ))
                                )}
                              </TableBody>
                            </Table>
                          </ScrollArea>
                        </div>
                      </DialogContent>
                    </Dialog>
                  </div>
                </div>

                <div className="space-y-3">
                  <Label className="text-xs uppercase tracking-wider opacity-70">Select Voice</Label>
                  <Select value={selectedVoice} onValueChange={setSelectedVoice}>
                    <SelectTrigger className="bg-[#1a1b1e] border-[#2a2b2e] h-12">
                      <SelectValue placeholder="Select a voice" />
                    </SelectTrigger>
                    <SelectContent className="bg-[#1a1b1e] border-[#2a2b2e] text-white">
                      {VOICES.map(voice => (
                        <SelectItem key={voice.id} value={voice.id} className="hover:bg-blue-500/20">
                          {voice.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <Label className="text-xs uppercase tracking-wider opacity-70">Speech Speed</Label>
                    <span className="text-xs font-mono text-blue-400">{speed.toFixed(1)}x</span>
                  </div>
                  <Slider 
                    value={[speed]} 
                    onValueChange={(v) => setSpeed(v[0])} 
                    min={0.5} 
                    max={2.0} 
                    step={0.1}
                    className="py-4"
                  />
                  <div className="flex justify-between text-[10px] uppercase tracking-tighter opacity-50 font-mono">
                    <span>Slow</span>
                    <span>Normal</span>
                    <span>Fast</span>
                  </div>
                </div>

                <Separator className="bg-[#2a2b2e]" />

                <div className="space-y-3">
                  <Label className="text-xs uppercase tracking-wider opacity-70">Input Source</Label>
                  <div className="grid grid-cols-2 gap-2">
                    <Button 
                      variant="outline" 
                      className="bg-[#1a1b1e] border-[#2a2b2e] hover:bg-blue-500/10 hover:text-blue-400 h-20 flex flex-col gap-2"
                      onClick={() => document.getElementById('doc-upload')?.click()}
                    >
                      <FileText className="w-5 h-5" />
                      <span className="text-[10px] uppercase">Document</span>
                    </Button>
                    <Button 
                      variant="outline" 
                      className="bg-[#1a1b1e] border-[#2a2b2e] hover:bg-blue-500/10 hover:text-blue-400 h-20 flex flex-col gap-2"
                      onClick={() => document.getElementById('audio-upload')?.click()}
                    >
                      <AudioLines className="w-5 h-5" />
                      <span className="text-[10px] uppercase">Audio</span>
                    </Button>
                  </div>
                  <input 
                    id="doc-upload" 
                    type="file" 
                    className="hidden" 
                    accept=".pdf,.txt,.docx,image/*" 
                    onChange={(e) => handleFileUpload(e, 'doc')}
                  />
                  <input 
                    id="audio-upload" 
                    type="file" 
                    className="hidden" 
                    accept="audio/*" 
                    onChange={(e) => handleFileUpload(e, 'audio')}
                  />
                </div>
              </CardContent>
            </Card>

            {/* Playback Status */}
            <Card className="hardware-surface border-none text-white">
              <CardContent className="pt-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className={`w-2 h-2 rounded-full ${isPlaying ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`} />
                    <span className="text-xs font-mono uppercase tracking-widest">
                      {isPlaying ? 'System Active' : 'System Standby'}
                    </span>
                  </div>
                  {isProcessing && (
                    <div className="flex items-center gap-2 text-blue-400">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span className="text-[10px] font-mono uppercase">Processing</span>
                    </div>
                  )}
                </div>
                
                <Button 
                  className={`w-full h-16 text-lg font-bold transition-all duration-300 ${
                    isPlaying 
                    ? 'bg-red-500 hover:bg-red-600 text-white' 
                    : 'bg-blue-600 hover:bg-blue-700 text-white active-glow'
                  }`}
                  onClick={playAudio}
                  disabled={isProcessing}
                >
                  {isProcessing ? (
                    <Loader2 className="w-6 h-6 animate-spin" />
                  ) : isPlaying ? (
                    <><Square className="w-6 h-6 mr-2 fill-current" /> Stop Reading</>
                  ) : (
                    <><Play className="w-6 h-6 mr-2 fill-current" /> Start Reading</>
                  )}
                </Button>
              </CardContent>
            </Card>
          </div>

          {/* Right Column: Text Editor */}
          <div className="lg:col-span-2">
            <Card className="hardware-surface border-none text-white h-full flex flex-col min-h-[600px]">
              <CardHeader className="flex flex-row items-center justify-between border-b border-[#2a2b2e] py-4">
                <div className="space-y-1">
                  <CardTitle className="text-sm font-mono uppercase tracking-widest text-muted-foreground">
                    Content Editor
                  </CardTitle>
                  <CardDescription className="text-[10px] text-muted-foreground uppercase">
                    {text.length} characters | {text.split(/\s+/).filter(Boolean).length} words {isPlaying && progress > 0 && `| Progress: ${progress}% (${currentChunkIndex + 1}/${totalChunks} chunks)`}
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button 
                    variant="ghost" 
                    size="icon" 
                    className="hover:bg-blue-500/10 hover:text-blue-400"
                    onClick={downloadAudio}
                    disabled={!audioBuffer}
                  >
                    <Download className="w-4 h-4" />
                  </Button>
                  <Button 
                    variant="ghost" 
                    size="icon" 
                    className="hover:bg-red-500/10 hover:text-red-500"
                    onClick={() => {
                      setText("");
                      clearProgress();
                      setAudioBuffer(null);
                      accumulatedBuffersRef.current = [];
                    }}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="flex-1 p-0 relative">
                <textarea
                  className="w-full h-full min-h-[500px] bg-transparent p-6 focus:outline-none resize-none font-sans text-lg leading-relaxed placeholder:text-muted-foreground/30"
                  placeholder="Paste your text here, or upload a document to begin..."
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                
                <AnimatePresence>
                  {isProcessing && (
                    <motion.div 
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="absolute inset-0 bg-black/60 backdrop-blur-sm flex flex-col items-center justify-center space-y-4 z-10"
                    >
                      <div className="relative">
                        <Loader2 className="w-12 h-12 text-blue-500 animate-spin" />
                        <div className="absolute inset-0 blur-xl bg-blue-500/20 animate-pulse" />
                      </div>
                      <div className="text-center">
                        <p className="text-sm font-mono uppercase tracking-widest text-blue-400">AI Processing</p>
                        <p className="text-xs text-muted-foreground mt-1">Extracting fluency from your document...</p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </CardContent>
              <div className="p-4 border-t border-[#2a2b2e] bg-[#1a1b1e]/50 flex justify-between items-center">
                <div className="flex items-center gap-2 text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
                  <Volume2 className="w-3 h-3" />
                  Output: 24kHz Mono PCM
                </div>
                <div className="flex items-center gap-2 text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
                  Status: Ready
                </div>
              </div>
            </Card>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

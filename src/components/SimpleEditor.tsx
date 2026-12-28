import React, { useState, useRef, useEffect, useCallback, useLayoutEffect } from "react";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import {
  MoreVertical, Code2, Bold, Italic, Underline, Strikethrough,
  Link, Image as ImageIcon, Smile, Code, Table2, AlignLeft,
  AlignCenter, AlignRight, AlignJustify, ListOrdered, List,
  IndentDecrease, IndentIncrease, RemoveFormatting, ChevronDown,
  Trash2, ExternalLink, Paperclip, FileText, FileUp, Quote, Minus, Sparkles, X, UserCheck,
  Highlighter, Type, Eraser, Undo2, Redo2, Monitor, Smartphone, Maximize2,
  ArrowUp, ArrowDown, Copy, Unlink, Upload, Link2, AlertTriangle, Rows3, Columns3,
} from "lucide-react";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select.tsx";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import {
  Popover, PopoverContent, PopoverTrigger,
} from "@/components/ui/popover.tsx";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog.tsx";
import { api } from "@/lib/api.ts";
import { safePreviewHtml } from "@/lib/email-preview.ts";
import {
  splitHtmlDocument,
  joinHtmlDocument,
  normalizeLinkUrl,
  utf8ByteLength,
  formatKb,
  EMAIL_FONTS,
  getFontSpec,
  getFontStack,
  convertLegacyFontTags,
  detectUsedGoogleFonts,
  ensureWebFontsInHtml,
  type HtmlDocumentShell,
} from "@/lib/editor-html.ts";
import { toast } from "sonner";

interface SimpleEditorProps {
  initialName?: string;
  initialHtml?: string;
  onSave: (name: string, html: string) => void;
  onCancel: () => void;
}

type CanvasViewMode = "fit" | "actual" | "email600" | "mobile";
type OverlayBox = { top: number; left: number; width: number; height: number };

// ─── Emoji list ────────────────────────────────────────────────────────────────
const EMOJIS = [
  "😀","😁","😂","🤣","😃","😄","😅","😆","😉","😊","😋","😎","😍","😘","🥰",
  "😗","😙","😚","🙂","🤗","🤩","🤔","🤨","😐","😑","😶","🙄","😏","😣","😥",
  "😮","🤐","😯","😪","😫","🥱","😴","😌","😛","😜","😝","🤤","😒","😓","😔",
  "😕","🙃","🤑","😲","☹️","🙁","😖","😞","😟","😤","😢","😭","😦","😧","😨",
  "😩","🤯","😬","😰","😱","🥵","🥶","😳","🤪","😵","🥴","😠","😡","🤬","😷",
  "🤒","🤕","🤢","🤮","🤧","😇","🥳","🥺","🤠","🤡","🤥","🤫","🤭","🧐","🤓",
  "👍","👎","👌","✌️","🤞","🤟","🤘","🤙","👈","👉","👆","👇","☝️","👋","🤚",
  "🖐️","✋","🖖","👏","🙌","🤲","🤝","🙏","✍️","💪","🦾","🦿","🦵","🦶","👂",
  "🦻","👃","❤️","🧡","💛","💚","💙","💜","🖤","🤍","🤎","💔","❣️","💕","💞",
  "💓","💗","💖","💘","💝","💟","☮️","✝️","☪️","🕉️","☸️","✡️","🔯","🕎","☯️",
  "🌟","⭐","🌙","☀️","🌈","🌊","🔥","💧","🌿","🍀","🌸","🌺","🌻","🌹","🍁",
  "🎉","🎊","🎈","🎁","🎀","🏆","🥇","🎯","🎮","🎲","🎵","🎶","🎸","🎹","🎺",
];

// ─── Color swatches ─────────────────────────────────────────────────────────────
const COLORS = [
  "#000000","#434343","#666666","#999999","#b7b7b7","#cccccc","#d9d9d9","#ffffff",
  "#ff0000","#ff4500","#ff9900","#ffff00","#00ff00","#00ffff","#0000ff","#9900ff",
  "#e6b8a2","#f4cccc","#fce5cd","#fff2cc","#d9ead3","#d0e4f7","#cfe2f3","#d9d2e9",
  "#dd7e6b","#ea9999","#f9cb9c","#ffe599","#b6d7a8","#9fc5e8","#9fc5e8","#b4a7d6",
  "#cc4125","#e06666","#f6b26b","#ffd966","#93c47d","#76a5af","#6fa8dc","#8e7cc3",
  "#a61c00","#cc0000","#e69138","#f1c232","#6aa84f","#45818e","#3d85c8","#674ea7",
  "#85200c","#990000","#b45f06","#bf9000","#38761d","#134f5c","#1155cc","#351c75",
  "#5b0f00","#660000","#783f04","#7f6000","#274e13","#0c343d","#1c4587","#20124d",
];

const HIGHLIGHT_PRESETS = [
  { label: "Yellow", color: "#fef08a" },
  { label: "Green", color: "#bbf7d0" },
  { label: "Red", color: "#fecaca" },
  { label: "Cyan", color: "#bae6fd" },
  { label: "Orange", color: "#fed7aa" },
  { label: "Pink", color: "#fbcfe8" },
  { label: "Purple", color: "#e9d5ff" },
  { label: "Gray", color: "#e2e8f0" },
];

const TEXT_COLOR_PRESETS = [
  { label: "Black", color: "#000000" },
  { label: "Dark Gray", color: "#334155" },
  { label: "Red", color: "#dc2626" },
  { label: "Blue", color: "#2563eb" },
  { label: "Green", color: "#16a34a" },
  { label: "Orange", color: "#ea580c" },
  { label: "Purple", color: "#9333ea" },
  { label: "White", color: "#ffffff" },
];

const EMPTY_SHELL: HtmlDocumentShell = {
  isFullDoc: false,
  isEmailLayout: false,
  doctype: "",
  htmlOpen: "",
  headHtml: "",
  betweenHeadAndBody: "",
  bodyOpen: "",
  afterBody: "",
  htmlClose: "",
  bodyBackgroundColor: "#ffffff",
  bodyClassName: "",
  fontImports: [],
  detectedWidth: 800,
};

const MAX_HISTORY = 40;
const GMAIL_CLIP_WARN_BYTES = 95 * 1024;
const GMAIL_CLIP_LIMIT_BYTES = 102 * 1024;

/**
 * Finds the safest logical block ancestor to move/duplicate/delete inside the canvas.
 * - For table-based email layouts (e.g., Talent Pulse): picks the section <tr> inside the main multi-row table.
 * - For simple/prose emails: picks the direct child block element of the editor root.
 */
function findEditableBlock(target: HTMLElement | null, root: HTMLElement | null): HTMLElement | null {
  if (!target || !root || target === root || !root.contains(target)) return null;

  // Walk upward to see if we're inside a table-based email section row.
  let curr: HTMLElement | null = target;
  const candidateRows: HTMLElement[] = [];
  while (curr && curr !== root) {
    if (curr.tagName === "TR") {
      const tbody = curr.parentElement;
      const rowCount = tbody ? Array.from(tbody.children).filter((c) => c.tagName === "TR").length : 0;
      if (rowCount >= 2) {
        candidateRows.push(curr);
      }
    }
    curr = curr.parentElement;
  }

  // Prefer the outermost meaningful multi-row <tr> (so moving a card moves its full section row).
  if (candidateRows.length > 0) {
    return candidateRows[candidateRows.length - 1];
  }

  // Otherwise pick the direct child block of the editor root.
  curr = target;
  while (curr.parentElement && curr.parentElement !== root) {
    curr = curr.parentElement;
  }
  if (curr === root) return null;
  // Don't offer delete/duplicate on a single wrapper table that holds the entire email.
  if (curr.tagName === "TABLE" && root.children.length === 1) return null;
  return curr;
}

function getRectRelativeTo(el: HTMLElement, container: HTMLElement): OverlayBox {
  const er = el.getBoundingClientRect();
  const cr = container.getBoundingClientRect();
  return {
    top: er.top - cr.top,
    left: er.left - cr.left,
    width: er.width,
    height: er.height,
  };
}

function syncImgDimensions(img: HTMLImageElement, widthPx: number, heightPx: number) {
  const w = Math.max(24, Math.round(widthPx));
  const h = Math.max(16, Math.round(heightPx));
  img.style.width = `${w}px`;
  img.style.height = `${h}px`;
  img.style.maxWidth = "100%";
  img.setAttribute("width", String(w));
  img.setAttribute("height", String(h));
}

export default function SimpleEditor({
  initialName = "",
  initialHtml = "",
  onSave,
  onCancel,
}: SimpleEditorProps) {
  const [name, setName] = useState(initialName || "Untitled Template");
  const [words, setWords] = useState(0);
  const [chars, setChars] = useState(0);
  const [htmlBytes, setHtmlBytes] = useState(0);
  const [isSourceMode, setIsSourceMode] = useState(false);

  // Preserved HTML wrapper (<DOCTYPE>, <html xmlns>, <head>, MSO comments, <body>)
  const docShellRef = useRef<HtmlDocumentShell>(EMPTY_SHELL);
  const [docMeta, setDocMeta] = useState<{
    isFullDoc: boolean;
    isEmailLayout: boolean;
    detectedWidth: number;
    bodyBackgroundColor: string;
    bodyClassName: string;
    fontImports: string[];
  }>({
    isFullDoc: false,
    isEmailLayout: false,
    detectedWidth: 800,
    bodyBackgroundColor: "#ffffff",
    bodyClassName: "",
    fontImports: [],
  });

  // Canvas view / responsive zoom state
  const [viewMode, setViewMode] = useState<CanvasViewMode>("fit");
  const [viewportWidth, setViewportWidth] = useState(1100);
  const [canvasContentHeight, setCanvasContentHeight] = useState(600);
  const [canvasContentWidth, setCanvasContentWidth] = useState(800);

  // Preview dialog state
  const [previewDoc, setPreviewDoc] = useState<string | null>(null);
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");

  // Color pickers controlled state
  const [textColorOpen, setTextColorOpen] = useState(false);
  const [highlightColorOpen, setHighlightColorOpen] = useState(false);
  const [customTextColor, setCustomTextColor] = useState("#dc2626");
  const [customHighlightColor, setCustomHighlightColor] = useState("#fef08a");
  const [tablePickerOpen, setTablePickerOpen] = useState(false);
  const [tableHovered, setTableHovered] = useState({ r: 0, c: 0 });
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);

  // Insert Link popover state
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("https://");
  const [linkTitle, setLinkTitle] = useState("");
  const [linkNewTab, setLinkNewTab] = useState(false);
  const [savedRange, setSavedRange] = useState<Range | null>(null);

  // Document attachment popover & files state
  const [documentPopoverOpen, setDocumentPopoverOpen] = useState(false);
  const [docTitle, setDocTitle] = useState("");
  const [docUrl, setDocUrl] = useState("https://");
  const [attachments, setAttachments] = useState<{ id: string; name: string; size: string; url: string; ext: string }[]>([]);

  // Active selected image state + floating toolbar popovers
  const [selectedImage, setSelectedImage] = useState<HTMLImageElement | null>(null);
  const [imageBox, setImageBox] = useState<OverlayBox | null>(null);
  const [resizeBadge, setResizeBadge] = useState<{ w: number; h: number } | null>(null);
  const [imgUrlOpen, setImgUrlOpen] = useState(false);
  const [imgUrlDraft, setImgUrlDraft] = useState("");
  const [imgAltOpen, setImgAltOpen] = useState(false);
  const [imgAltDraft, setImgAltDraft] = useState("");
  const [imgLinkOpen, setImgLinkOpen] = useState(false);
  const [imgLinkDraft, setImgLinkDraft] = useState("");

  // Active selected link / button state
  const [selectedLink, setSelectedLink] = useState<HTMLAnchorElement | null>(null);
  const [linkBox, setLinkBox] = useState<OverlayBox | null>(null);
  const [editLinkOpen, setEditLinkOpen] = useState(false);
  const [editLinkUrl, setEditLinkUrl] = useState("");
  const [editLinkText, setEditLinkText] = useState("");
  const [editLinkNewTab, setEditLinkNewTab] = useState(false);
  const [editLinkBg, setEditLinkBg] = useState("");
  const [editLinkColor, setEditLinkColor] = useState("");

  // Active editable block & table cell
  const [selectedBlock, setSelectedBlock] = useState<HTMLElement | null>(null);
  const [blockBox, setBlockBox] = useState<OverlayBox | null>(null);
  const [selectedCell, setSelectedCell] = useState<HTMLTableCellElement | null>(null);

  // Drag & drop state
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [dropTargetImg, setDropTargetImg] = useState<HTMLImageElement | null>(null);
  const dragDepthRef = useRef(0);

  // Undo / Redo history stack (tracks bodyInner HTML)
  const historyRef = useRef<string[]>([]);
  const historyIdxRef = useRef<number>(-1);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const typingTimerRef = useRef<number | null>(null);

  // Refs
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const sizerRef = useRef<HTMLDivElement>(null);
  const scaleWrapRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceFileInputRef = useRef<HTMLInputElement>(null);
  const documentFileInputRef = useRef<HTMLInputElement>(null);
  const lastRangeRef = useRef<Range | null>(null);
  const initializedRef = useRef(false);

  // Compute active canvas width & zoom (never smaller than the email's real scrollWidth in Fit/100% modes)
  const effectiveTemplateWidth = Math.max(docMeta.detectedWidth, canvasContentWidth);
  const activeCanvasWidth =
    viewMode === "mobile"
      ? 390
      : viewMode === "email600"
      ? 600
      : effectiveTemplateWidth;

  const availableWidth = Math.max(320, viewportWidth - 64);
  const activeZoom =
    viewMode === "fit"
      ? Math.min(1, Math.max(0.35, availableWidth / activeCanvasWidth))
      : 1;

  // ── History helpers ────────────────────────────────────────────────────────
  const syncHistoryFlags = useCallback(() => {
    setCanUndo(historyIdxRef.current > 0);
    setCanRedo(historyIdxRef.current < historyRef.current.length - 1);
  }, []);

  const pushHistory = useCallback((html?: string) => {
    const snap = html ?? editorRef.current?.innerHTML ?? "";
    const cur = historyRef.current[historyIdxRef.current];
    if (cur === snap) return;
    const next = historyRef.current.slice(0, historyIdxRef.current + 1);
    next.push(snap);
    if (next.length > MAX_HISTORY) next.shift();
    historyRef.current = next;
    historyIdxRef.current = next.length - 1;
    syncHistoryFlags();
  }, [syncHistoryFlags]);

  const scheduleHistorySnapshot = useCallback(() => {
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      pushHistory();
    }, 350);
  }, [pushHistory]);

  const applyShellMeta = useCallback((shell: HtmlDocumentShell) => {
    docShellRef.current = shell;
    setDocMeta({
      isFullDoc: shell.isFullDoc,
      isEmailLayout: shell.isEmailLayout,
      detectedWidth: shell.detectedWidth,
      bodyBackgroundColor: shell.bodyBackgroundColor,
      bodyClassName: shell.bodyClassName,
      fontImports: shell.fontImports,
    });
    setCanvasContentWidth(shell.detectedWidth);
  }, []);

  // ── Counts & byte size ─────────────────────────────────────────────────────
  const updateCounts = useCallback(() => {
    const inner = isSourceMode ? sourceRef.current?.value || "" : editorRef.current?.innerHTML || "";
    const full = isSourceMode ? inner : joinHtmlDocument(docShellRef.current, inner);
    setHtmlBytes(utf8ByteLength(full));
    if (!isSourceMode && editorRef.current) {
      const text = editorRef.current.innerText || "";
      setChars(text.length);
      setWords(text.trim() ? text.trim().split(/\s+/).length : 0);
    }
  }, [isSourceMode]);

  // ── Overlay position measurement ───────────────────────────────────────────
  const measureOverlays = useCallback(() => {
    const sizer = sizerRef.current;
    if (!sizer || isSourceMode) {
      setImageBox(null);
      setLinkBox(null);
      setBlockBox(null);
      return;
    }
    if (selectedImage && editorRef.current?.contains(selectedImage)) {
      setImageBox(getRectRelativeTo(selectedImage, sizer));
    } else {
      setImageBox(null);
      if (selectedImage) setSelectedImage(null);
    }
    if (selectedLink && editorRef.current?.contains(selectedLink)) {
      setLinkBox(getRectRelativeTo(selectedLink, sizer));
    } else {
      setLinkBox(null);
      if (selectedLink) setSelectedLink(null);
    }
    if (selectedBlock && editorRef.current?.contains(selectedBlock)) {
      setBlockBox(getRectRelativeTo(selectedBlock, sizer));
    } else {
      setBlockBox(null);
      if (selectedBlock) setSelectedBlock(null);
    }
  }, [selectedImage, selectedLink, selectedBlock, isSourceMode]);

  // ── Init ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    const { shell, bodyInner } = splitHtmlDocument(initialHtml);
    applyShellMeta(shell);
    if (editorRef.current) {
      editorRef.current.innerHTML = bodyInner;
    }
    if (sourceRef.current) {
      sourceRef.current.value = initialHtml;
    }

    historyRef.current = [bodyInner];
    historyIdxRef.current = 0;
    syncHistoryFlags();

    if (initialHtml) {
      const found: { id: string; name: string; size: string; url: string; ext: string }[] = [];
      const regex = /\/uploads\/([a-zA-Z0-9_\-.]+)/g;
      let m;
      const seen = new Set<string>();
      while ((m = regex.exec(initialHtml)) !== null) {
        const fullUrl = `/uploads/${m[1]}`;
        if (seen.has(fullUrl)) continue;
        seen.add(fullUrl);
        const cleanName = m[1].replace(/^\d+_/, "");
        const ext = cleanName.split(".").pop()?.toUpperCase() || "FILE";
        found.push({
          id: String(Date.now() + Math.random()),
          name: cleanName,
          size: "Attached Document",
          url: fullUrl,
          ext,
        });
      }
      if (found.length > 0) setAttachments(found);
    }

    // Measure after DOM paint
    requestAnimationFrame(() => {
      updateCounts();
      if (editorRef.current) {
        setCanvasContentHeight(Math.max(600, editorRef.current.scrollHeight));
        const realW = editorRef.current.scrollWidth;
        if (realW > shell.detectedWidth && shell.isEmailLayout) {
          setCanvasContentWidth(Math.min(1600, realW));
        }
      }
    });
  }, [initialHtml, applyShellMeta, syncHistoryFlags, updateCounts]);

  // Clean up typing debounce timer on unmount
  useEffect(() => {
    return () => {
      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    };
  }, []);

  // Observe scroll area width (for Fit zoom) & editor content height (for sizer box)
  useEffect(() => {
    const scrollEl = scrollAreaRef.current;
    const editorEl = editorRef.current;
    if (!scrollEl && !editorEl) return;

    const ro = new ResizeObserver(() => {
      if (scrollEl) setViewportWidth(scrollEl.clientWidth);
      if (editorEl) setCanvasContentHeight(Math.max(600, editorEl.scrollHeight));
      requestAnimationFrame(measureOverlays);
    });
    if (scrollEl) {
      setViewportWidth(scrollEl.clientWidth);
      ro.observe(scrollEl);
    }
    if (editorEl) {
      setCanvasContentHeight(Math.max(600, editorEl.scrollHeight));
      ro.observe(editorEl);
    }
    return () => ro.disconnect();
  }, [measureOverlays]);

  // Re-measure overlays whenever selection, zoom, width, scroll, or window changes
  useLayoutEffect(() => {
    const raf = requestAnimationFrame(measureOverlays);
    return () => cancelAnimationFrame(raf);
  }, [selectedImage, selectedLink, selectedBlock, activeZoom, activeCanvasWidth, canvasContentHeight, measureOverlays]);

  useEffect(() => {
    const scrollEl = scrollAreaRef.current;
    const onScrollOrResize = () => requestAnimationFrame(measureOverlays);
    scrollEl?.addEventListener("scroll", onScrollOrResize, { passive: true });
    window.addEventListener("resize", onScrollOrResize, { passive: true });
    return () => {
      scrollEl?.removeEventListener("scroll", onScrollOrResize);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [measureOverlays]);

  const clearSelections = useCallback(() => {
    setSelectedImage(null);
    setSelectedLink(null);
    setSelectedBlock(null);
    setSelectedCell(null);
    setImageBox(null);
    setLinkBox(null);
    setBlockBox(null);
    setImgUrlOpen(false);
    setImgAltOpen(false);
    setImgLinkOpen(false);
    setEditLinkOpen(false);
  }, []);

  // ── Undo / Redo actions ────────────────────────────────────────────────────
  const handleUndo = useCallback(() => {
    if (isSourceMode || historyIdxRef.current <= 0 || !editorRef.current) return;
    if (typingTimerRef.current) {
      window.clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    historyIdxRef.current -= 1;
    editorRef.current.innerHTML = historyRef.current[historyIdxRef.current] ?? "";
    syncHistoryFlags();
    clearSelections();
    updateCounts();
  }, [isSourceMode, syncHistoryFlags, clearSelections, updateCounts]);

  const handleRedo = useCallback(() => {
    if (isSourceMode || historyIdxRef.current >= historyRef.current.length - 1 || !editorRef.current) return;
    historyIdxRef.current += 1;
    editorRef.current.innerHTML = historyRef.current[historyIdxRef.current] ?? "";
    syncHistoryFlags();
    clearSelections();
    updateCounts();
  }, [isSourceMode, syncHistoryFlags, clearSelections, updateCounts]);

  // Global keyboard shortcuts for Undo/Redo inside the editor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isSourceMode) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      // Don't hijack undo inside text inputs (template name, URL popovers, etc.)
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isSourceMode, handleUndo, handleRedo]);

  // ── execCommand wrapper ────────────────────────────────────────────────────
  const execCmd = (command: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    updateCounts();
    pushHistory();
  };

  // ── Source toggle (preserves full HTML doc shell verbatim) ─────────────────
  const toggleSourceMode = () => {
    if (isSourceMode) {
      const raw = sourceRef.current?.value ?? "";
      const { shell, bodyInner } = splitHtmlDocument(raw);
      applyShellMeta(shell);
      if (editorRef.current) editorRef.current.innerHTML = bodyInner;
      pushHistory(bodyInner);
    } else {
      const inner = editorRef.current?.innerHTML ?? "";
      const full = joinHtmlDocument(docShellRef.current, inner);
      if (sourceRef.current) sourceRef.current.value = full;
    }
    setIsSourceMode((prev) => !prev);
    clearSelections();
    requestAnimationFrame(updateCounts);
  };

  // ── Persistent Selection Range Tracking ────────────────────────────────────
  const saveSelection = useCallback(() => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0).cloneRange();
      setSavedRange(range);
      lastRangeRef.current = range;
    }
  }, []);

  const restoreSelection = useCallback(() => {
    const targetRange = lastRangeRef.current || savedRange;
    if (!targetRange) return;
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(targetRange);
    }
  }, [savedRange]);

  const insertVariableAtSelection = (tag: string) => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const textNode = document.createTextNode(tag);
      range.insertNode(textNode);
      range.setStartAfter(textNode);
      range.setEndAfter(textNode);
      sel.removeAllRanges();
      sel.addRange(range);
      lastRangeRef.current = range.cloneRange();
    } else {
      document.execCommand("insertHTML", false, tag);
    }
    updateCounts();
    pushHistory();
  };

  const applyCustomFontFamily = (fontName: string) => {
    if (!editorRef.current) return;
    const stack = getFontStack(fontName);
    const spec = getFontSpec(fontName);

    // Ensure Google Font is loaded immediately in the editor canvas.
    if (spec?.googleCssUrl) {
      setDocMeta((prev) =>
        prev.fontImports.includes(spec.googleCssUrl!)
          ? prev
          : { ...prev, fontImports: [...prev.fontImports, spec.googleCssUrl!] }
      );
    }

    editorRef.current.focus();
    restoreSelection();
    document.execCommand("fontName", false, "__BREVO_FONT__");
    editorRef.current.querySelectorAll('font[face="__BREVO_FONT__"]').forEach((fontEl) => {
      const span = document.createElement("span");
      span.style.fontFamily = stack;
      span.innerHTML = fontEl.innerHTML;
      fontEl.parentNode?.replaceChild(span, fontEl);
    });
    // Also clean any font-family wrapper Chrome inserted with styleWithCSS.
    editorRef.current.querySelectorAll<HTMLElement>('[style*="__BREVO_FONT__"]').forEach((el) => {
      el.style.fontFamily = stack;
    });
    updateCounts();
    saveSelection();
    pushHistory();
  };

  const applyCustomFontSize = (pixelSize: string) => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();
    document.execCommand("fontSize", false, "7");
    const fontElements = editorRef.current.querySelectorAll('font[size="7"]');
    fontElements.forEach((fontEl) => {
      const span = document.createElement("span");
      span.style.fontSize = `${pixelSize}px`;
      span.innerHTML = fontEl.innerHTML;
      fontEl.parentNode?.replaceChild(span, fontEl);
    });
    updateCounts();
    saveSelection();
    pushHistory();
  };

  const convertFontTagsToInlineStyle = (html: string): string => convertLegacyFontTags(html);

  // ── Clear Highlight / Text Color ───────────────────────────────────────────
  const clearHighlight = () => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    try {
      document.execCommand("styleWithCSS", false, "true");
      document.execCommand("hiliteColor", false, "rgba(0,0,0,0)");
      document.execCommand("backColor", false, "rgba(0,0,0,0)");
    } catch {}
    try {
      let curr: Node | null = range.commonAncestorContainer;
      while (curr && curr !== editorRef.current) {
        if (curr.nodeType === Node.ELEMENT_NODE) {
          const el = curr as HTMLElement;
          if (el.style.backgroundColor || el.style.background || el.tagName === "MARK") {
            el.style.backgroundColor = "";
            el.style.background = "";
            if (el.tagName === "MARK") {
              const span = document.createElement("span");
              span.innerHTML = el.innerHTML;
              el.parentNode?.replaceChild(span, el);
            }
          }
        }
        curr = curr.parentNode;
      }
      const container = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as HTMLElement)
        : range.commonAncestorContainer.parentElement;
      if (container && editorRef.current.contains(container)) {
        container.querySelectorAll("span, mark, font, b, i, u, em, strong, p, div, a").forEach((node) => {
          const el = node as HTMLElement;
          if (range.intersectsNode(el)) {
            el.style.backgroundColor = "";
            el.style.background = "";
            if (el.tagName === "MARK") {
              const span = document.createElement("span");
              span.innerHTML = el.innerHTML;
              el.parentNode?.replaceChild(span, el);
            }
          }
        });
      }
    } catch (e) {
      console.error("Clear highlight DOM cleanup error:", e);
    }
    saveSelection();
    updateCounts();
    pushHistory();
  };

  const clearTextColor = () => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    restoreSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    try {
      document.execCommand("styleWithCSS", false, "true");
      document.execCommand("foreColor", false, "#000000");
    } catch {}
    try {
      let curr: Node | null = range.commonAncestorContainer;
      while (curr && curr !== editorRef.current) {
        if (curr.nodeType === Node.ELEMENT_NODE) {
          const el = curr as HTMLElement;
          if (el.style.color || el.tagName === "FONT") {
            el.style.color = "";
            if (el.tagName === "FONT") el.removeAttribute("color");
          }
        }
        curr = curr.parentNode;
      }
      const container = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as HTMLElement)
        : range.commonAncestorContainer.parentElement;
      if (container && editorRef.current.contains(container)) {
        container.querySelectorAll("span, font, b, i, u, em, strong, p, div, a").forEach((node) => {
          const el = node as HTMLElement;
          if (range.intersectsNode(el)) {
            el.style.color = "";
            if (el.tagName === "FONT") el.removeAttribute("color");
          }
        });
      }
    } catch (e) {
      console.error("Clear text color DOM cleanup error:", e);
    }
    saveSelection();
    updateCounts();
    pushHistory();
  };

  const applyColor = (cmd: "hiliteColor" | "foreColor", color: string) => {
    if (!editorRef.current) return;
    editorRef.current.focus();
    const isClear = color === "transparent" || color === "inherit" || color === "clear" || color === "";
    if (cmd === "hiliteColor" && isClear) return clearHighlight();
    if (cmd === "foreColor" && isClear) return clearTextColor();
    restoreSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    try {
      document.execCommand("styleWithCSS", false, "true");
      if (cmd === "foreColor") {
        document.execCommand("foreColor", false, color);
      } else {
        document.execCommand("hiliteColor", false, color);
        document.execCommand("backColor", false, color);
      }
    } catch (err) {
      console.error("Formatting error:", err);
    }
    saveSelection();
    updateCounts();
    pushHistory();
  };

  // ── Insert Link logic ──────────────────────────────────────────────────────
  const openLinkPopover = () => {
    saveSelection();
    const sel = window.getSelection();
    const text = sel?.toString() || "";
    setLinkTitle(text);
    setLinkUrl("https://");
    setLinkNewTab(false);
    setLinkPopoverOpen(true);
  };

  const applyLink = () => {
    const href = normalizeLinkUrl(linkUrl);
    if (!href || href === "https://") return void toast.error("Enter a link address first.");
    restoreSelection();
    editorRef.current?.focus();
    if (!linkTitle) {
      document.execCommand("createLink", false, href);
    } else {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        sel.getRangeAt(0).deleteContents();
        const a = document.createElement("a");
        a.href = href;
        a.textContent = linkTitle;
        if (linkNewTab) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
        sel.getRangeAt(0).insertNode(a);
        sel.collapseToEnd();
      } else {
        const a = document.createElement("a");
        a.href = href;
        a.textContent = linkTitle || href;
        if (linkNewTab) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
        document.execCommand("insertHTML", false, a.outerHTML);
      }
    }
    setLinkPopoverOpen(false);
    updateCounts();
    pushHistory();
  };

  // ── Upload & Insert / Replace Image (Cloudflare R2) ────────────────────────
  const uploadAndInsertImage = useCallback(async (file: File, targetImg?: HTMLImageElement | null, dropRange?: Range | null) => {
    if (!file.type.startsWith("image/")) {
      toast.error("Please drop or select an image file (PNG, JPG, GIF, WebP).");
      return;
    }
    const toastId = toast.loading(targetImg ? `Replacing image with ${file.name}...` : `Uploading ${file.name}...`);
    try {
      const { url } = await api.uploadFile(file);
      toast.dismiss(toastId);

      if (targetImg && editorRef.current?.contains(targetImg)) {
        targetImg.src = url;
        targetImg.setAttribute("src", url);
        toast.success("Image replaced!");
        requestAnimationFrame(() => {
          updateCounts();
          pushHistory();
          measureOverlays();
        });
        return;
      }

      editorRef.current?.focus();
      const sel = window.getSelection();
      const range = dropRange || lastRangeRef.current;
      if (range && sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
      document.execCommand(
        "insertHTML",
        false,
        `<img src="${url}" alt="${file.name.replace(/"/g, "&quot;")}" style="max-width:100%;width:100%;height:auto;display:block;margin:8px auto;" data-resizable="true" />`
      );
      toast.success("Image inserted!");
      requestAnimationFrame(() => {
        updateCounts();
        pushHistory();
      });
    } catch (err: any) {
      toast.dismiss(toastId);
      toast.error(`Image upload failed: ${err.message || "Unknown error"}`);
    }
  }, [updateCounts, pushHistory, measureOverlays]);

  const insertImageUrl = () => {
    const url = prompt("Enter image URL:");
    if (!url) return;
    execCmd("insertHTML", `<img src="${url.trim()}" style="max-width:100%;width:100%;height:auto;display:block;margin:8px auto;" data-resizable="true" />`);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    saveSelection();
    await uploadAndInsertImage(file, null, lastRangeRef.current);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleReplaceImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedImage) return;
    await uploadAndInsertImage(file, selectedImage, null);
    if (replaceFileInputRef.current) replaceFileInputRef.current.value = "";
  };

  // Drag & Drop handlers on editor canvas
  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFile(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const t = e.target as HTMLElement | null;
    if (t && t.tagName === "IMG" && editorRef.current?.contains(t)) {
      setDropTargetImg(t as HTMLImageElement);
    } else {
      setDropTargetImg(null);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFile(false);
      setDropTargetImg(null);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    const hoveredImg =
      dropTargetImg ||
      ((e.target as HTMLElement | null)?.tagName === "IMG" && editorRef.current?.contains(e.target as Node)
        ? (e.target as HTMLImageElement)
        : null);
    setDropTargetImg(null);

    const files = Array.from(e.dataTransfer.files || []);
    const imageFile = files.find((f) => f.type.startsWith("image/"));
    if (!imageFile) return;

    // If dropped directly onto an existing image, replace it in place!
    if (hoveredImg) {
      setSelectedImage(hoveredImg);
      await uploadAndInsertImage(imageFile, hoveredImg, null);
      return;
    }

    // Try to place caret where user dropped.
    let dropRange: Range | null = null;
    const docAny = document as any;
    if (docAny.caretRangeFromPoint) {
      dropRange = docAny.caretRangeFromPoint(e.clientX, e.clientY);
    } else if (docAny.caretPositionFromPoint) {
      const pos = docAny.caretPositionFromPoint(e.clientX, e.clientY);
      if (pos) {
        const r = document.createRange();
        r.setStart(pos.offsetNode, pos.offset);
        r.collapse(true);
        dropRange = r;
      }
    }
    await uploadAndInsertImage(imageFile, null, dropRange);
  };

  // ── Document / File attachment logic ───────────────────────────────────────
  const insertDocumentCard = (fileName: string, size: string, url: string) => {
    const cleanName = fileName.replace(/^(\d+_)+/, "").replace(/_/g, " ");
    const fileExt = (fileName.split(".").pop() || "FILE").toUpperCase();
    let badgeBg = "#3b82f6";
    if (["PDF"].includes(fileExt)) badgeBg = "#ef4444";
    else if (["DOC", "DOCX", "PAGES"].includes(fileExt)) badgeBg = "#2563eb";
    else if (["XLS", "XLSX", "CSV", "NUMBERS"].includes(fileExt)) badgeBg = "#10b981";
    else if (["PPT", "PPTX", "KEYNOTE"].includes(fileExt)) badgeBg = "#f97316";
    else if (["ZIP", "RAR", "7Z", "TAR", "GZ"].includes(fileExt)) badgeBg = "#8b5cf6";
    else if (["TXT", "MD", "RTF"].includes(fileExt)) badgeBg = "#64748b";

    const downloadUrl = `/api/download?url=${encodeURIComponent(url)}&name=${encodeURIComponent(cleanName)}`;
    const html = `
      <table border="0" cellpadding="0" cellspacing="0" style="margin: 16px 0; background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; max-width: 480px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; box-shadow: 0 1px 3px rgba(0,0,0,0.06);" data-file-attachment="true">
        <tr>
          <td style="padding: 12px 14px; vertical-align: middle; width: 44px;">
            <div style="width: 42px; height: 42px; background-color: ${badgeBg}; color: #ffffff; border-radius: 8px; font-weight: bold; font-size: 11px; text-align: center; line-height: 42px; text-transform: uppercase; letter-spacing: 0.5px;">
              ${fileExt.slice(0, 4)}
            </div>
          </td>
          <td style="padding: 12px 16px 12px 0; vertical-align: middle;">
            <div style="font-size: 14px; font-weight: 600; color: #0f172a; margin-bottom: 4px; line-height: 1.3;">
              <a href="${url}" target="_blank" style="color: #0f172a; text-decoration: none;">${cleanName}</a>
            </div>
            <div style="font-size: 12px; color: #64748b; line-height: 1.3;">
              <span>📎 Attachment ${size ? `• ${size}` : ""}</span>
              <span style="display: inline-block; margin-left: 12px;">
                <a href="${url}" target="_blank" style="color: #0284c7; font-weight: 600; text-decoration: none;">👁️ View</a>
                <span style="color: #cbd5e1; margin: 0 6px;">|</span>
                <a href="${downloadUrl}" target="_blank" style="color: #ef4444; font-weight: 600; text-decoration: none;">⬇️ Download</a>
              </span>
            </div>
          </td>
        </tr>
      </table><p><br></p>
    `;
    execCmd("insertHTML", html);
  };

  const handleDocumentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const toastId = toast.loading(`Uploading ${file.name} to Cloudflare R2...`);
    try {
      const result = await api.uploadFile(file);
      toast.dismiss(toastId);
      toast.success(`${file.name} uploaded successfully!`);
      const fileSizeStr =
        result.size < 1024 * 1024
          ? `${(result.size / 1024).toFixed(1)} KB`
          : `${(result.size / (1024 * 1024)).toFixed(2)} MB`;
      const ext = result.fileName.split(".").pop()?.toUpperCase() || "FILE";
      insertDocumentCard(result.fileName, fileSizeStr, result.url);
      setAttachments((prev) => [
        ...prev.filter((a) => a.url !== result.url),
        { id: String(Date.now()), name: result.fileName, size: fileSizeStr, url: result.url, ext },
      ]);
    } catch (err: any) {
      toast.dismiss(toastId);
      toast.error(`Upload failed: ${err.message || "Unknown error"}`);
    }
    if (documentFileInputRef.current) documentFileInputRef.current.value = "";
  };

  const applyDocumentUrl = () => {
    if (!docUrl) return;
    const title = docTitle.trim() || docUrl.split("/").pop() || "Attached Document";
    const ext = title.split(".").pop()?.toUpperCase() || "FILE";
    setAttachments((prev) => [
      ...prev.filter((a) => a.url !== docUrl),
      { id: String(Date.now()), name: title, size: "URL Link", url: docUrl, ext },
    ]);
    setDocumentPopoverOpen(false);
    setDocTitle("");
    setDocUrl("https://");
  };

  const insertCalloutBox = (type: "note" | "warning" | "success" = "note") => {
    const map = {
      note: { bg: "#f0f9ff", border: "#0284c7", icon: "💡", title: "Note" },
      warning: { bg: "#fffbe0", border: "#d97706", icon: "⚠️", title: "Warning" },
      success: { bg: "#f0fdf4", border: "#16a34a", icon: "✅", title: "Tip" },
    }[type];
    execCmd(
      "insertHTML",
      `<div style="background-color:${map.bg};border-left:4px solid ${map.border};padding:12px 16px;border-radius:6px;margin:12px 0;font-family:sans-serif;"><div style="font-weight:700;font-size:14px;color:#1e293b;margin-bottom:4px;">${map.icon} ${map.title}</div><div style="font-size:14px;color:#334155;line-height:1.5;">Add your detailed information or instructions here...</div></div><p><br></p>`
    );
  };

  const insertBlockquote = () => {
    execCmd(
      "insertHTML",
      `<blockquote style="border-left:3px solid #cbd5e1;padding-left:14px;margin:14px 0;color:#475569;font-style:italic;font-size:15px;line-height:1.6;">"Insert quote or emphasized text here..."</blockquote><p><br></p>`
    );
  };

  const insertHorizontalRule = () => {
    execCmd("insertHTML", `<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;" /><p><br></p>`);
  };

  // ── Click inside editor — select image, link/button, cell, and block ───────
  const handleEditorClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const root = editorRef.current;
    if (!root) return;

    const anchor = target.closest("a") as HTMLAnchorElement | null;
    if (anchor && root.contains(anchor)) {
      e.preventDefault(); // Never navigate away while editing
    }

    // Track editable block & cell
    const cell = target.closest("td, th") as HTMLTableCellElement | null;
    setSelectedCell(cell && root.contains(cell) ? cell : null);
    setSelectedBlock(findEditableBlock(target, root));

    if (target.tagName === "IMG") {
      const img = target as HTMLImageElement;
      setSelectedImage(img);
      setImgUrlDraft(img.getAttribute("src") || img.src || "");
      setImgAltDraft(img.getAttribute("alt") || "");
      setImgLinkDraft(anchor && root.contains(anchor) ? anchor.getAttribute("href") || "" : "");
      setSelectedLink(null);
      setEditLinkOpen(false);
    } else {
      setSelectedImage(null);
      setImgUrlOpen(false);
      setImgAltOpen(false);
      setImgLinkOpen(false);

      if (anchor && root.contains(anchor)) {
        setSelectedLink(anchor);
        setEditLinkUrl(anchor.getAttribute("href") || "");
        setEditLinkText(anchor.textContent?.trim() || "");
        setEditLinkNewTab(anchor.getAttribute("target") === "_blank");
        setEditLinkBg(anchor.style.backgroundColor || "");
        setEditLinkColor(anchor.style.color || "");
      } else {
        setSelectedLink(null);
        setEditLinkOpen(false);
      }
    }
    requestAnimationFrame(measureOverlays);
  };

  // ── Image actions (percent resize, natural reset, align, URL, alt, link, drag resize) ──
  const resizeImagePct = (pct: number) => {
    if (!selectedImage) return;
    const parentW = selectedImage.parentElement?.clientWidth || activeCanvasWidth;
    const natRatio = selectedImage.naturalWidth && selectedImage.naturalHeight
      ? selectedImage.naturalWidth / selectedImage.naturalHeight
      : selectedImage.offsetWidth / Math.max(1, selectedImage.offsetHeight);
    const targetW = Math.round((parentW * pct) / 100);
    selectedImage.style.width = `${pct}%`;
    selectedImage.style.maxWidth = "100%";
    selectedImage.style.height = "auto";
    selectedImage.setAttribute("width", String(targetW));
    selectedImage.setAttribute("height", String(Math.round(targetW / natRatio)));
    updateCounts();
    pushHistory();
    requestAnimationFrame(measureOverlays);
  };

  const resetImageSize = () => {
    if (!selectedImage) return;
    const w = selectedImage.naturalWidth || selectedImage.offsetWidth;
    const h = selectedImage.naturalHeight || selectedImage.offsetHeight;
    syncImgDimensions(selectedImage, w, h);
    updateCounts();
    pushHistory();
    requestAnimationFrame(measureOverlays);
  };

  const alignImage = (align: "left" | "center" | "right") => {
    if (!selectedImage) return;
    selectedImage.style.display = "block";
    if (align === "left") {
      selectedImage.style.marginLeft = "0";
      selectedImage.style.marginRight = "auto";
    } else if (align === "center") {
      selectedImage.style.marginLeft = "auto";
      selectedImage.style.marginRight = "auto";
    } else {
      selectedImage.style.marginLeft = "auto";
      selectedImage.style.marginRight = "0";
    }
    updateCounts();
    pushHistory();
    requestAnimationFrame(measureOverlays);
  };

  const applyImageUrlEdit = () => {
    if (!selectedImage) return;
    const trimmed = imgUrlDraft.trim();
    if (!trimmed) return void toast.error("Enter a valid image URL.");
    selectedImage.src = trimmed;
    selectedImage.setAttribute("src", trimmed);
    setImgUrlOpen(false);
    updateCounts();
    pushHistory();
    requestAnimationFrame(measureOverlays);
  };

  const applyImageAltEdit = () => {
    if (!selectedImage) return;
    selectedImage.setAttribute("alt", imgAltDraft.trim());
    setImgAltOpen(false);
    updateCounts();
    pushHistory();
    toast.success("Alt text updated.");
  };

  const applyImageLinkEdit = () => {
    if (!selectedImage) return;
    const raw = imgLinkDraft.trim();
    const existingA = selectedImage.parentElement?.tagName === "A" ? (selectedImage.parentElement as HTMLAnchorElement) : null;
    if (!raw) {
      if (existingA) {
        existingA.parentNode?.insertBefore(selectedImage, existingA);
        existingA.remove();
        toast.success("Image link removed.");
      }
    } else {
      const href = normalizeLinkUrl(raw);
      if (existingA) {
        existingA.setAttribute("href", href);
      } else {
        const a = document.createElement("a");
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.style.textDecoration = "none";
        selectedImage.parentNode?.insertBefore(a, selectedImage);
        a.appendChild(selectedImage);
      }
      toast.success("Image link updated.");
    }
    setImgLinkOpen(false);
    updateCounts();
    pushHistory();
    requestAnimationFrame(measureOverlays);
  };

  // Live 4-corner drag-to-resize (accounts for canvas zoom + updates HTML attrs)
  const startDragResize = (corner: "nw" | "ne" | "sw" | "se") => (e: React.MouseEvent) => {
    if (!selectedImage) return;
    e.preventDefault();
    e.stopPropagation();
    const img = selectedImage;
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = img.offsetWidth || img.naturalWidth || 200;
    const startH = img.offsetHeight || img.naturalHeight || 100;
    const ratio = (img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : startW / Math.max(1, startH));
    const signX = corner === "ne" || corner === "se" ? 1 : -1;
    const signY = corner === "sw" || corner === "se" ? 1 : -1;
    let rafId = 0;

    const onMove = (mv: MouseEvent) => {
      const dx = ((mv.clientX - startX) / activeZoom) * signX;
      const dy = ((mv.clientY - startY) / activeZoom) * signY;
      const newW = Math.max(32, Math.round(startW + dx));
      const newH = mv.shiftKey ? Math.max(20, Math.round(startH + dy)) : Math.max(20, Math.round(newW / ratio));
      syncImgDimensions(img, newW, newH);
      setResizeBadge({ w: newW, h: newH });
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(measureOverlays);
    };

    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      if (rafId) cancelAnimationFrame(rafId);
      setResizeBadge(null);
      updateCounts();
      pushHistory();
      requestAnimationFrame(measureOverlays);
    };

    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  };

  const deleteImage = () => {
    if (!selectedImage) return;
    selectedImage.remove();
    setSelectedImage(null);
    setImageBox(null);
    updateCounts();
    pushHistory();
  };

  // ── Existing Link / Button actions ─────────────────────────────────────────
  const applyExistingLinkEdit = () => {
    if (!selectedLink) return;
    const href = normalizeLinkUrl(editLinkUrl);
    if (!href) return void toast.error("Enter a valid URL.");
    selectedLink.setAttribute("href", href);
    if (editLinkNewTab) {
      selectedLink.setAttribute("target", "_blank");
      selectedLink.setAttribute("rel", "noopener noreferrer");
    } else {
      selectedLink.removeAttribute("target");
      selectedLink.removeAttribute("rel");
    }
    // Preserve inner HTML structure if link wraps images or styled spans; only replace text when simple.
    const hasChildElements = selectedLink.children.length > 0;
    if (!hasChildElements && editLinkText !== "") {
      selectedLink.textContent = editLinkText;
    }
    if (editLinkBg) selectedLink.style.backgroundColor = editLinkBg;
    if (editLinkColor) selectedLink.style.color = editLinkColor;
    setEditLinkOpen(false);
    toast.success("Link updated.");
    updateCounts();
    pushHistory();
    requestAnimationFrame(measureOverlays);
  };

  const unlinkSelected = () => {
    if (!selectedLink) return;
    const parent = selectedLink.parentNode;
    if (!parent) return;
    while (selectedLink.firstChild) {
      parent.insertBefore(selectedLink.firstChild, selectedLink);
    }
    selectedLink.remove();
    setSelectedLink(null);
    setLinkBox(null);
    setEditLinkOpen(false);
    updateCounts();
    pushHistory();
  };

  // ── Block Move / Duplicate / Delete ────────────────────────────────────────
  const moveBlock = (direction: -1 | 1) => {
    if (!selectedBlock || !selectedBlock.parentElement) return;
    const sibling =
      direction === -1
        ? selectedBlock.previousElementSibling
        : selectedBlock.nextElementSibling;
    if (!sibling) return;
    if (direction === -1) {
      selectedBlock.parentElement.insertBefore(selectedBlock, sibling);
    } else {
      selectedBlock.parentElement.insertBefore(sibling, selectedBlock);
    }
    updateCounts();
    pushHistory();
    requestAnimationFrame(measureOverlays);
  };

  const duplicateBlock = () => {
    if (!selectedBlock || !selectedBlock.parentElement) return;
    const clone = selectedBlock.cloneNode(true) as HTMLElement;
    selectedBlock.parentElement.insertBefore(clone, selectedBlock.nextSibling);
    setSelectedBlock(clone);
    toast.success("Section duplicated.");
    updateCounts();
    pushHistory();
    requestAnimationFrame(measureOverlays);
  };

  const deleteBlock = () => {
    if (!selectedBlock) return;
    selectedBlock.remove();
    clearSelections();
    toast.success("Section removed (Ctrl+Z to undo).");
    updateCounts();
    pushHistory();
  };

  // ── Table insert & quick row/column editing ────────────────────────────────
  const insertTable = (rows: number, cols: number) => {
    let html = `<table style="border-collapse:collapse;width:100%;margin:8px 0;">`;
    for (let r = 0; r < rows; r++) {
      html += "<tr>";
      for (let c = 0; c < cols; c++) {
        html += `<td style="border:1px solid #ccc;padding:8px 12px;min-width:60px;">&nbsp;</td>`;
      }
      html += "</tr>";
    }
    html += "</table><p><br></p>";
    execCmd("insertHTML", html);
  };

  const tableAddRow = (where: "above" | "below") => {
    const row = selectedCell?.parentElement as HTMLTableRowElement | null;
    if (!row || row.tagName !== "TR" || !row.parentElement) return;
    const newRow = row.cloneNode(true) as HTMLTableRowElement;
    Array.from(newRow.cells).forEach((td) => { td.innerHTML = "&nbsp;"; });
    row.parentElement.insertBefore(newRow, where === "above" ? row : row.nextSibling);
    updateCounts();
    pushHistory();
    requestAnimationFrame(measureOverlays);
  };

  const tableDeleteRow = () => {
    const row = selectedCell?.parentElement as HTMLTableRowElement | null;
    if (!row || row.tagName !== "TR" || !row.parentElement) return;
    const rows = Array.from(row.parentElement.children).filter((c) => c.tagName === "TR");
    if (rows.length <= 1) return void toast.error("Cannot delete the last row.");
    row.remove();
    clearSelections();
    updateCounts();
    pushHistory();
  };

  const tableAddColumn = () => {
    const cell = selectedCell;
    if (!cell) return;
    const row = cell.parentElement as HTMLTableRowElement | null;
    const table = row?.closest("table");
    if (!row || !table) return;
    const colIdx = cell.cellIndex;
    Array.from(table.rows).forEach((r) => {
      const refCell = r.cells[colIdx] || r.cells[r.cells.length - 1];
      if (!refCell) return;
      const newCell = refCell.cloneNode(false) as HTMLTableCellElement;
      newCell.innerHTML = "&nbsp;";
      r.insertBefore(newCell, refCell.nextSibling);
    });
    updateCounts();
    pushHistory();
    requestAnimationFrame(measureOverlays);
  };

  const tableDeleteColumn = () => {
    const cell = selectedCell;
    if (!cell) return;
    const row = cell.parentElement as HTMLTableRowElement | null;
    const table = row?.closest("table");
    if (!row || !table) return;
    if (row.cells.length <= 1) return void toast.error("Cannot delete the last column.");
    const colIdx = cell.cellIndex;
    Array.from(table.rows).forEach((r) => {
      if (r.cells[colIdx]) r.cells[colIdx].remove();
    });
    clearSelections();
    updateCounts();
    pushHistory();
  };

  // ── Full HTML getter & Save ────────────────────────────────────────────────
  const currentFullHtml = () => {
    if (isSourceMode) return sourceRef.current?.value || "";
    const inner = editorRef.current?.innerHTML || "";
    return joinHtmlDocument(docShellRef.current, inner);
  };

  const handleSave = () => {
    let html = currentFullHtml();
    if (!html.trim() && initialHtml.trim()) {
      toast.error("The template is empty, so it was not saved. Undo your change or cancel.");
      return;
    }
    if (isSourceMode) {
      const { shell, bodyInner } = splitHtmlDocument(html);
      const cleanBody = convertFontTagsToInlineStyle(bodyInner).replace(
        /<(span|a)[^>]*data-attachment-file[^>]*>.*?<\/\1>/gi,
        ""
      );
      html = joinHtmlDocument(shell, cleanBody);
    } else {
      const cleanBody = convertFontTagsToInlineStyle(editorRef.current?.innerHTML || "").replace(
        /<(span|a)[^>]*data-attachment-file[^>]*>.*?<\/\1>/gi,
        ""
      );
      html = joinHtmlDocument(docShellRef.current, cleanBody);
    }
    html = ensureWebFontsInHtml(html);
    onSave(name, html);
  };

  const sizeWarn = htmlBytes >= GMAIL_CLIP_WARN_BYTES;
  const sizeDanger = htmlBytes >= GMAIL_CLIP_LIMIT_BYTES;
  // Never add outer p-8 padding on table-based emails (even if <head>/<body> were stripped earlier):
  // p-8 stole 64px from a 960px table and clipped the right edge!
  const canvasPaddingClass = docMeta.isFullDoc || docMeta.isEmailLayout ? "p-0" : "p-8";

  // Helper to clamp floating toolbar horizontally inside sizer bounds
  const clampToolbarLeft = (left: number, estWidth = 340) => {
    const maxW = activeCanvasWidth * activeZoom;
    return Math.max(4, Math.min(left, Math.max(4, maxW - estWidth)));
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="fixed inset-0 bg-background flex flex-col z-50 overflow-hidden">
      {/* Load Google Fonts referenced in the email <head> (e.g., Poppins) */}
      {docMeta.fontImports.map((href) => (
        <link key={href} rel="stylesheet" href={href} />
      ))}

      {/* Hidden inputs for image replace */}
      <input
        type="file"
        accept="image/*"
        ref={replaceFileInputRef}
        onChange={handleReplaceImageFile}
        className="hidden"
      />

      {/* ── Top Bar ──────────────────────────────────────────────────────── */}
      <div className="h-14 bg-card border-b flex items-center justify-between px-4 shrink-0 gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="text-base font-semibold border-transparent hover:border-input focus:border-input w-64 shadow-none bg-transparent"
            placeholder="Template Name"
          />
          {/* Template Width & Gmail Size indicator */}
          <div
            className={`hidden md:flex items-center gap-1.5 text-[11px] font-medium px-2 py-1 rounded-full border shrink-0 ${
              sizeDanger
                ? "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900"
                : sizeWarn
                ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900"
                : "bg-muted/60 text-muted-foreground border-border"
            }`}
            title={
              sizeDanger
                ? "Over Gmail's ~102 KB clip limit — Gmail will hide the bottom & unsubscribe link."
                : sizeWarn
                ? "Approaching Gmail's ~102 KB clip limit."
                : `Detected template width: ${docMeta.detectedWidth}px${docMeta.isFullDoc ? " (full HTML preserved)" : ""}`
            }
          >
            {sizeWarn && <AlertTriangle className="size-3" />}
            <span>{docMeta.detectedWidth}px</span>
            <span className="opacity-50">•</span>
            <span>{formatKb(htmlBytes)}</span>
            {docMeta.isFullDoc && (
              <>
                <span className="opacity-50">•</span>
                <span className="text-emerald-600 dark:text-emerald-400">Head Kept</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Responsive / Zoom switcher */}
          {!isSourceMode && (
            <div className="hidden sm:flex items-center bg-muted p-0.5 rounded-md border">
              <button
                type="button"
                onClick={() => setViewMode("fit")}
                title={`Auto-fit ${docMeta.detectedWidth}px to screen (${Math.round(activeZoom * 100)}%)`}
                className={`px-2 py-1 text-xs rounded-sm flex items-center gap-1 cursor-pointer transition-colors ${
                  viewMode === "fit" ? "bg-background shadow-xs font-semibold text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Maximize2 className="size-3" />
                <span>Fit{viewMode === "fit" && activeZoom < 1 ? ` ${Math.round(activeZoom * 100)}%` : ""}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("actual")}
                title={`Actual size (${docMeta.detectedWidth}px)`}
                className={`px-2 py-1 text-xs rounded-sm flex items-center gap-1 cursor-pointer transition-colors ${
                  viewMode === "actual" ? "bg-background shadow-xs font-semibold text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Monitor className="size-3" />
                <span>100%</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("email600")}
                title="Standard 600px email width"
                className={`px-2 py-1 text-xs rounded-sm cursor-pointer transition-colors ${
                  viewMode === "email600" ? "bg-background shadow-xs font-semibold text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                600px
              </button>
              <button
                type="button"
                onClick={() => setViewMode("mobile")}
                title="Mobile view (390px)"
                className={`px-2 py-1 text-xs rounded-sm flex items-center gap-1 cursor-pointer transition-colors ${
                  viewMode === "mobile" ? "bg-background shadow-xs font-semibold text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Smartphone className="size-3" />
              </button>
            </div>
          )}

          <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const raw = currentFullHtml();
              const { shell, bodyInner } = splitHtmlDocument(raw);
              setPreviewDoc(ensureWebFontsInHtml(joinHtmlDocument(shell, convertFontTagsToInlineStyle(bodyInner))));
              setPreviewDevice("desktop");
            }}
          >
            Preview
          </Button>
          <Button size="sm" onClick={handleSave} className="bg-primary text-primary-foreground hover:bg-primary/90">
            Save &amp; Quit
          </Button>
          <Button variant="ghost" size="icon">
            <MoreVertical className="size-4" />
          </Button>
        </div>
      </div>

      {/* ── Wide Preview Dialog (Desktop / Mobile Toggle) ────────────────── */}
      <Dialog open={previewDoc !== null} onOpenChange={(o) => !o && setPreviewDoc(null)}>
        <DialogContent className="w-[95vw] max-w-[1140px] h-[88vh] flex flex-col">
          <DialogHeader className="flex flex-row items-center justify-between gap-4 pr-8">
            <div>
              <DialogTitle>Preview: {name}</DialogTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                {docMeta.detectedWidth}px template • {formatKb(htmlBytes)}
                {(() => {
                  const used = detectUsedGoogleFonts(previewDoc ?? "");
                  return used.length > 0
                    ? ` • Web font (${used.map((f) => f.name).join(", ")}) loads in Apple Mail/iOS/Outlook Mac; Gmail Web & Outlook Windows fall back to ${used[0].msoFallback}.`
                    : " • Email-safe font (renders identically across Gmail, Outlook & Apple Mail).";
                })()}
              </p>
            </div>
            <div className="flex items-center bg-muted p-0.5 rounded-md border shrink-0">
              <button
                type="button"
                onClick={() => setPreviewDevice("desktop")}
                className={`px-2.5 py-1 text-xs rounded-sm flex items-center gap-1.5 cursor-pointer ${
                  previewDevice === "desktop" ? "bg-background shadow-xs font-semibold" : "text-muted-foreground"
                }`}
              >
                <Monitor className="size-3.5" /> Desktop
              </button>
              <button
                type="button"
                onClick={() => setPreviewDevice("mobile")}
                className={`px-2.5 py-1 text-xs rounded-sm flex items-center gap-1.5 cursor-pointer ${
                  previewDevice === "mobile" ? "bg-background shadow-xs font-semibold" : "text-muted-foreground"
                }`}
              >
                <Smartphone className="size-3.5" /> Mobile (390px)
              </button>
            </div>
          </DialogHeader>
          <div className="flex-1 bg-muted/40 rounded-md p-3 flex justify-center overflow-auto">
            <iframe
              title="Template preview"
              srcDoc={safePreviewHtml(previewDoc ?? "")}
              sandbox="allow-same-origin"
              className="h-full border rounded bg-white shadow-sm transition-all duration-150"
              style={{ width: previewDevice === "mobile" ? "390px" : "100%" }}
            />
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Toolbar ──────────────────────────────────────────────────────── */}
      {isSourceMode && (
        <div className="h-11 bg-card border-b flex items-center px-3 gap-2 shrink-0">
          <Button variant="outline" size="sm" className="h-8" onClick={toggleSourceMode}>
            <Code2 className="size-4" /> Back to visual editor
          </Button>
          <span className="text-xs text-muted-foreground">
            Editing the full HTML document (including &lt;head&gt; &amp; MSO tags). Size: {formatKb(htmlBytes)}.
          </span>
        </div>
      )}
      {!isSourceMode && (
        <div className="h-11 bg-card border-b flex items-center px-3 gap-0.5 overflow-x-auto shrink-0">
          {/* Source */}
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={toggleSourceMode} title="Source Code">
            <Code2 className="size-4" />
          </Button>
          <div className="w-px h-5 bg-border mx-1" />

          {/* Undo / Redo */}
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            disabled={!canUndo}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            disabled={!canRedo}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleRedo}
            title="Redo (Ctrl+Shift+Z)"
          >
            <Redo2 className="size-4" />
          </Button>
          <div className="w-px h-5 bg-border mx-1" />

          {/* Font family (inline CSS stack + automatic Google Font head loader) */}
          <Select defaultValue="Arial" onValueChange={(v) => applyCustomFontFamily(v)}>
            <SelectTrigger className="w-32 h-8 border-transparent hover:border-input text-sm" onMouseDown={saveSelection}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="w-56">
              <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Email-Safe (All Clients)
              </div>
              {EMAIL_FONTS.filter((f) => f.category === "safe").map((f) => (
                <SelectItem key={f.name} value={f.name} onMouseDown={saveSelection} style={{ fontFamily: f.stack }}>
                  {f.name}
                </SelectItem>
              ))}
              <div className="h-px bg-border my-1" />
              <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Web Fonts (+ Arial Fallback)
              </div>
              {EMAIL_FONTS.filter((f) => f.category === "google").map((f) => (
                <SelectItem key={f.name} value={f.name} onMouseDown={saveSelection} style={{ fontFamily: f.stack }}>
                  {f.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Font size */}
          <Select onValueChange={(v) => applyCustomFontSize(v)}>
            <SelectTrigger className="w-20 h-8 border-transparent hover:border-input text-xs font-medium" onMouseDown={saveSelection}>
              <SelectValue placeholder="Size" />
            </SelectTrigger>
            <SelectContent>
              {["10", "12", "14", "16", "18", "20", "24", "28", "32", "36", "48"].map((sz) => (
                <SelectItem key={sz} value={sz} onMouseDown={saveSelection}>{sz}px</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="w-px h-5 bg-border mx-1" />

          {/* Personalization Tag / Variable Selector */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1 text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100"
                onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}
                title="Insert Dynamic Contact Variable"
              >
                <UserCheck className="size-3.5" />
                <span>Add Variable</span>
                <ChevronDown className="size-3 opacity-60 ml-0.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <div className="px-2 py-1 text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                Dynamic Contact Tags
              </div>
              {[
                { label: "First Name", tag: "{{first_name}}" },
                { label: "Last Name", tag: "{{last_name}}" },
                { label: "Full Name", tag: "{{full_name}}" },
                { label: "Email Address", tag: "{{email}}" },
                { label: "Company Name", tag: "{{company}}" },
                { label: "Job Title", tag: "{{designation}}" },
              ].map((v) => (
                <DropdownMenuItem
                  key={v.tag}
                  onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}
                  onClick={(e) => { e.preventDefault(); insertVariableAtSelection(v.tag); }}
                  className="cursor-pointer flex items-center justify-between"
                >
                  <span className="font-medium">{v.label}</span>
                  <code className="text-[10px] bg-muted px-1.5 py-0.5 rounded text-emerald-600 dark:text-emerald-400">{v.tag}</code>
                </DropdownMenuItem>
              ))}
              <div className="h-px bg-border my-1" />
              <DropdownMenuItem
                onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}
                onClick={(e) => { e.preventDefault(); insertVariableAtSelection("{{unsubscribe_url}}"); }}
                className="cursor-pointer flex items-center justify-between text-red-600 dark:text-red-400"
              >
                <span className="font-medium">Unsubscribe Link</span>
                <code className="text-[10px] bg-red-50 dark:bg-red-950 px-1.5 py-0.5 rounded">{"{{unsubscribe_url}}"}</code>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="w-px h-5 bg-border mx-1" />

          {/* Basic formatting */}
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("bold")} title="Bold"><Bold className="size-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("italic")} title="Italic"><Italic className="size-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("underline")} title="Underline"><Underline className="size-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("strikeThrough")} title="Strikethrough"><Strikethrough className="size-4" /></Button>
          <div className="w-px h-5 bg-border mx-1" />

          {/* Font / Text color */}
          <Popover open={textColorOpen} onOpenChange={setTextColorOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                title="Text Color"
                className="h-8 px-1.5 flex items-center gap-0.5 hover:bg-muted"
                onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}
              >
                <div className="flex flex-col items-center justify-center">
                  <Type className="size-4 text-foreground" />
                  <div className="w-3.5 h-1 rounded-full bg-red-600 -mt-0.5" />
                </div>
                <ChevronDown className="size-2.5 opacity-60 ml-0.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-68 p-3 space-y-3 z-50" align="start" sideOffset={5} onOpenAutoFocus={(e) => e.preventDefault()}>
              <div className="flex items-center justify-between border-b pb-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                  <Type className="size-3.5 text-primary" />
                  <span>Text Color</span>
                </div>
                <button
                  type="button"
                  className="text-[11px] text-slate-600 hover:text-primary dark:text-slate-400 font-semibold hover:underline cursor-pointer flex items-center gap-1"
                  onMouseDown={(e) => { e.preventDefault(); clearTextColor(); setTextColorOpen(false); }}
                >
                  <Eraser className="size-3" /> Clear
                </button>
              </div>
              <div className="flex items-center gap-1.5 justify-between">
                {TEXT_COLOR_PRESETS.map((p) => (
                  <button
                    key={p.color}
                    type="button"
                    title={p.label}
                    className="w-5 h-5 rounded-full border border-gray-300 hover:scale-125 transition-transform cursor-pointer shadow-2xs"
                    style={{ backgroundColor: p.color }}
                    onMouseDown={(e) => { e.preventDefault(); applyColor("foreColor", p.color); setTextColorOpen(false); }}
                  />
                ))}
              </div>
              <div className="grid grid-cols-8 gap-1 max-h-32 overflow-y-auto p-0.5">
                {COLORS.map((c, idx) => (
                  <button
                    key={`${c}-${idx}`}
                    type="button"
                    className="w-5 h-5 rounded-xs border border-gray-300 hover:scale-125 transition-transform cursor-pointer"
                    style={{ backgroundColor: c }}
                    onMouseDown={(e) => { e.preventDefault(); applyColor("foreColor", c); setTextColorOpen(false); }}
                  />
                ))}
              </div>
              <div className="pt-2 border-t flex items-center gap-2">
                <input type="color" value={customTextColor} onChange={(e) => setCustomTextColor(e.target.value)} className="w-7 h-7 rounded border cursor-pointer p-0 shrink-0" />
                <Input value={customTextColor} onChange={(e) => setCustomTextColor(e.target.value)} placeholder="#000000" className="h-7 text-xs font-mono uppercase" />
                <Button type="button" size="sm" className="h-7 text-xs px-2.5 shrink-0" onMouseDown={(e) => { e.preventDefault(); applyColor("foreColor", customTextColor); setTextColorOpen(false); }}>
                  Apply
                </Button>
              </div>
            </PopoverContent>
          </Popover>

          {/* Text Highlight color */}
          <Popover open={highlightColorOpen} onOpenChange={setHighlightColorOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                title="Text Highlight Color"
                className="h-8 px-1.5 flex items-center gap-0.5 hover:bg-muted"
                onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}
              >
                <div className="flex flex-col items-center justify-center">
                  <Highlighter className="size-4 text-amber-500" />
                  <div className="w-3.5 h-1 rounded-full bg-yellow-400 -mt-0.5" />
                </div>
                <ChevronDown className="size-2.5 opacity-60 ml-0.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-68 p-3 space-y-3 z-50" align="start" sideOffset={5} onOpenAutoFocus={(e) => e.preventDefault()}>
              <div className="flex items-center justify-between border-b pb-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                  <Highlighter className="size-3.5 text-amber-500" />
                  <span>Text Highlight</span>
                </div>
                <button
                  type="button"
                  className="text-[11px] text-red-600 hover:underline font-semibold cursor-pointer flex items-center gap-1"
                  onMouseDown={(e) => { e.preventDefault(); clearHighlight(); setHighlightColorOpen(false); }}
                >
                  <Eraser className="size-3" /> Clear
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {HIGHLIGHT_PRESETS.map((p) => (
                  <button
                    key={p.color}
                    type="button"
                    className="flex items-center gap-1.5 p-1 rounded border hover:scale-105 transition-transform cursor-pointer text-left"
                    onMouseDown={(e) => { e.preventDefault(); applyColor("hiliteColor", p.color); setHighlightColorOpen(false); }}
                  >
                    <span className="w-4 h-4 rounded-full border border-black/10 shrink-0" style={{ backgroundColor: p.color }} />
                    <span className="text-[10px] font-medium truncate">{p.label}</span>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-8 gap-1 max-h-28 overflow-y-auto p-0.5">
                {COLORS.map((c, idx) => (
                  <button
                    key={`${c}-${idx}`}
                    type="button"
                    className="w-5 h-5 rounded-xs border border-gray-300 hover:scale-125 transition-transform cursor-pointer"
                    style={{ backgroundColor: c }}
                    onMouseDown={(e) => { e.preventDefault(); applyColor("hiliteColor", c); setHighlightColorOpen(false); }}
                  />
                ))}
              </div>
              <div className="pt-2 border-t flex items-center gap-2">
                <input type="color" value={customHighlightColor} onChange={(e) => setCustomHighlightColor(e.target.value)} className="w-7 h-7 rounded border cursor-pointer p-0 shrink-0" />
                <Input value={customHighlightColor} onChange={(e) => setCustomHighlightColor(e.target.value)} placeholder="#fef08a" className="h-7 text-xs font-mono uppercase" />
                <Button type="button" size="sm" className="h-7 text-xs px-2.5 shrink-0" onMouseDown={(e) => { e.preventDefault(); applyColor("hiliteColor", customHighlightColor); setHighlightColorOpen(false); }}>
                  Apply
                </Button>
              </div>
            </PopoverContent>
          </Popover>
          <div className="w-px h-5 bg-border mx-1" />

          {/* Insert Link popover */}
          <Popover open={linkPopoverOpen} onOpenChange={setLinkPopoverOpen}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" title="Insert Link" onClick={openLinkPopover}>
                <Link className="size-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80 p-4" align="start" side="bottom">
              <div className="space-y-3">
                <div>
                  <label className="text-xs text-muted-foreground font-medium block mb-1">Link target</label>
                  <Input
                    value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)}
                    placeholder="https://"
                    className="h-9 text-sm"
                    autoFocus
                    onKeyDown={(e) => e.key === "Enter" && applyLink()}
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground font-medium block mb-1">Link title</label>
                  <Input
                    value={linkTitle}
                    onChange={(e) => setLinkTitle(e.target.value)}
                    placeholder="Display text"
                    className="h-9 text-sm"
                    onKeyDown={(e) => e.key === "Enter" && applyLink()}
                  />
                </div>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={linkNewTab} onChange={(e) => setLinkNewTab(e.target.checked)} className="rounded" />
                  Open in new tab
                </label>
                <div className="flex justify-end pt-1">
                  <Button size="sm" onClick={applyLink} className="rounded-full px-5">Insert</Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>

          {/* Image */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" title="Insert Image (or drag & drop onto canvas)">
                <ImageIcon className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
                <Upload className="size-4 mr-2" /> Upload from computer
              </DropdownMenuItem>
              <DropdownMenuItem onClick={insertImageUrl}>
                <Link2 className="size-4 mr-2" /> From URL…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <input type="file" accept="image/*" ref={fileInputRef} onChange={handleImageUpload} className="hidden" />

          {/* Attach Document & Blocks */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" title="Attach Document or Insert Block">
                <Paperclip className="size-4 text-blue-600 dark:text-blue-400" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuItem onClick={() => documentFileInputRef.current?.click()} className="cursor-pointer">
                <FileUp className="size-4 mr-2 text-blue-500" /> Upload File from Computer…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setDocumentPopoverOpen(true)} className="cursor-pointer">
                <FileText className="size-4 mr-2 text-emerald-500" /> Attach Document Link / URL…
              </DropdownMenuItem>
              <div className="h-px bg-border my-1" />
              <DropdownMenuItem onClick={() => insertCalloutBox("note")} className="cursor-pointer">
                <Sparkles className="size-4 mr-2 text-amber-500" /> Insert Callout Note Box
              </DropdownMenuItem>
              <DropdownMenuItem onClick={insertBlockquote} className="cursor-pointer">
                <Quote className="size-4 mr-2 text-purple-500" /> Insert Quote Block
              </DropdownMenuItem>
              <DropdownMenuItem onClick={insertHorizontalRule} className="cursor-pointer">
                <Minus className="size-4 mr-2 text-gray-500" /> Insert Horizontal Line
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Popover open={documentPopoverOpen} onOpenChange={setDocumentPopoverOpen}>
            <PopoverContent className="w-80 p-4" align="start" side="bottom">
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold border-b pb-2">
                  <Paperclip className="size-4 text-primary" /> Attach Document / File
                </div>
                <div>
                  <label className="text-xs text-muted-foreground font-medium block mb-1">Document URL *</label>
                  <Input value={docUrl} onChange={(e) => setDocUrl(e.target.value)} placeholder="https://example.com/document.pdf" className="h-9 text-sm" autoFocus onKeyDown={(e) => e.key === "Enter" && applyDocumentUrl()} />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground font-medium block mb-1">Document Title (Optional)</label>
                  <Input value={docTitle} onChange={(e) => setDocTitle(e.target.value)} placeholder="e.g. Project Specs v2.pdf" className="h-9 text-sm" onKeyDown={(e) => e.key === "Enter" && applyDocumentUrl()} />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <Button variant="outline" size="sm" onClick={() => setDocumentPopoverOpen(false)}>Cancel</Button>
                  <Button size="sm" onClick={applyDocumentUrl}>Attach File</Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>
          <input type="file" ref={documentFileInputRef} onChange={handleDocumentUpload} className="hidden" accept="*/*" />

          {/* Emoji Popover */}
          <Popover open={emojiPickerOpen} onOpenChange={setEmojiPickerOpen}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" title="Insert Emoji" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}>
                <Smile className="size-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-72 p-2 z-50" align="start" sideOffset={5}>
              <div className="grid grid-cols-10 gap-0.5 max-h-48 overflow-y-auto">
                {EMOJIS.map((em, i) => (
                  <button
                    key={i}
                    className="text-lg hover:bg-muted rounded p-0.5 leading-none cursor-pointer"
                    onMouseDown={(e) => { e.preventDefault(); restoreSelection(); execCmd("insertText", em); setEmojiPickerOpen(false); }}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>

          {/* Code block */}
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            title="Code Block"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => execCmd("insertHTML", `<pre style="background:#f4f4f4;padding:12px 16px;border-radius:6px;font-family:monospace;font-size:13px;border:1px solid #e0e0e0;"><code>// code here</code></pre><p><br></p>`)}
          >
            <Code className="size-4" />
          </Button>

          {/* Table Popover */}
          <Popover open={tablePickerOpen} onOpenChange={setTablePickerOpen}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" title="Insert Table" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}>
                <Table2 className="size-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-3 z-50" align="start" sideOffset={5}>
              <p className="text-xs text-muted-foreground mb-2">
                {tableHovered.r > 0 ? `${tableHovered.r} × ${tableHovered.c}` : "Select table size"}
              </p>
              <div className="grid gap-0.5" style={{ gridTemplateColumns: "repeat(8, 1fr)" }}>
                {Array.from({ length: 6 }, (_, r) =>
                  Array.from({ length: 8 }, (_, c) => (
                    <div
                      key={`${r}-${c}`}
                      className="w-5 h-5 border rounded-sm cursor-pointer transition-colors"
                      style={{
                        backgroundColor: r < tableHovered.r && c < tableHovered.c ? "#3b82f6" : "transparent",
                        borderColor: r < tableHovered.r && c < tableHovered.c ? "#3b82f6" : "#d1d5db",
                      }}
                      onMouseEnter={() => setTableHovered({ r: r + 1, c: c + 1 })}
                      onClick={() => { insertTable(r + 1, c + 1); setTablePickerOpen(false); }}
                    />
                  ))
                )}
              </div>
            </PopoverContent>
          </Popover>

          {/* Contextual Table Row/Column Actions when cursor is inside a table cell */}
          {selectedCell && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-7 ml-1 text-[11px] gap-1 px-2 border-blue-200 text-blue-700 dark:text-blue-300 dark:border-blue-800">
                  <Rows3 className="size-3" /> Table
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-44">
                <DropdownMenuItem onClick={() => tableAddRow("above")}><Rows3 className="size-3.5 mr-2" /> Insert Row Above</DropdownMenuItem>
                <DropdownMenuItem onClick={() => tableAddRow("below")}><Rows3 className="size-3.5 mr-2" /> Insert Row Below</DropdownMenuItem>
                <DropdownMenuItem onClick={tableDeleteRow} className="text-red-600"><Trash2 className="size-3.5 mr-2" /> Delete Row</DropdownMenuItem>
                <div className="h-px bg-border my-1" />
                <DropdownMenuItem onClick={tableAddColumn}><Columns3 className="size-3.5 mr-2" /> Insert Column Right</DropdownMenuItem>
                <DropdownMenuItem onClick={tableDeleteColumn} className="text-red-600"><Trash2 className="size-3.5 mr-2" /> Delete Column</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <div className="w-px h-5 bg-border mx-1" />

          {/* Alignment */}
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("justifyLeft")} title="Align Left"><AlignLeft className="size-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("justifyCenter")} title="Align Center"><AlignCenter className="size-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("justifyRight")} title="Align Right"><AlignRight className="size-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("justifyFull")} title="Justify"><AlignJustify className="size-4" /></Button>
          <div className="w-px h-5 bg-border mx-1" />

          {/* Lists / indent */}
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("insertOrderedList")} title="Ordered List"><ListOrdered className="size-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("insertUnorderedList")} title="Unordered List"><List className="size-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("outdent")} title="Outdent"><IndentDecrease className="size-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("indent")} title="Indent"><IndentIncrease className="size-4" /></Button>
          <div className="w-px h-5 bg-border mx-1" />

          {/* Clear formatting */}
          <Button variant="ghost" size="icon" className="h-8 w-8" onMouseDown={(e) => e.preventDefault()} onClick={() => execCmd("removeFormat")} title="Clear Formatting"><RemoveFormatting className="size-4" /></Button>
        </div>
      )}

      {/* ── Editor Canvas ─────────────────────────────────────────────────── */}
      <div
        ref={scrollAreaRef}
        className="flex-1 overflow-auto bg-muted/40 p-6 flex flex-col items-center relative"
        onDragEnter={!isSourceMode ? handleDragEnter : undefined}
        onDragOver={!isSourceMode ? handleDragOver : undefined}
        onDragLeave={!isSourceMode ? handleDragLeave : undefined}
        onDrop={!isSourceMode ? handleDrop : undefined}
      >
        {/* Top Attachment Bar */}
        {attachments.length > 0 && (
          <div
            className="mb-3 bg-white dark:bg-slate-900 border shadow-sm rounded-md px-5 py-3 flex items-center justify-between gap-3 shrink-0"
            style={{ width: `${Math.min(Math.max(activeCanvasWidth * activeZoom, 390), availableWidth)}px` }}
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Paperclip className="size-4 text-blue-600 dark:text-blue-400" />
              <span>Attached Files ({attachments.length}):</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {attachments.map((att) => (
                <div key={att.id} className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 border rounded-lg px-3 py-1.5 text-xs">
                  <div className="w-5 h-5 rounded bg-blue-600 text-white flex items-center justify-center text-[9px] font-bold uppercase shrink-0">
                    {att.ext.slice(0, 3)}
                  </div>
                  <div className="flex flex-col max-w-[180px]">
                    <a href={att.url} target="_blank" rel="noreferrer" className="font-semibold hover:underline truncate">
                      {att.name}
                    </a>
                    <span className="text-[10px] text-slate-500">{att.size || "Attached File"}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAttachments(attachments.filter((a) => a.id !== att.id))}
                    className="text-slate-400 hover:text-red-500 ml-1 cursor-pointer"
                    title="Remove attachment"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Source mode full-width textarea */}
        <div
          className={`w-full max-w-5xl bg-white border shadow-sm rounded-md ${isSourceMode ? "" : "hidden"}`}
        >
          <textarea
            ref={sourceRef}
            onChange={updateCounts}
            className="w-full min-h-[70vh] p-6 font-mono text-sm resize-y focus:outline-none rounded-md"
            placeholder="<!DOCTYPE html><html><body>...</body></html>"
          />
        </div>

        {/* Visual mode — Adaptive sizer wrapper + crisp 1:1 overlays */}
        <div
          ref={sizerRef}
          className={`relative shrink-0 ${isSourceMode ? "hidden" : ""}`}
          style={{
            width: `${activeCanvasWidth * activeZoom}px`,
            height: `${canvasContentHeight * activeZoom}px`,
          }}
        >
          {/* Scaled Email Paper */}
          <div
            ref={scaleWrapRef}
            className={`shadow-md rounded-md ring-1 ring-border origin-top-left box-content ${
              viewMode === "mobile" || viewMode === "email600" ? "overflow-x-auto" : "overflow-visible"
            }`}
            style={{
              width: `${activeCanvasWidth}px`,
              backgroundColor: docMeta.bodyBackgroundColor || "#ffffff",
              transform: activeZoom !== 1 ? `scale(${activeZoom})` : undefined,
            }}
          >
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              onInput={() => {
                updateCounts();
                saveSelection();
                scheduleHistorySnapshot();
                if (editorRef.current) setCanvasContentHeight(Math.max(600, editorRef.current.scrollHeight));
                requestAnimationFrame(measureOverlays);
              }}
              onMouseUp={saveSelection}
              onKeyUp={saveSelection}
              onFocus={saveSelection}
              onClick={handleEditorClick}
              onPaste={async (e) => {
                // Upload pasted screenshot/image files to R2 instead of embedding base64
                const items = Array.from(e.clipboardData?.files || []);
                const imgFile = items.find((f) => f.type.startsWith("image/"));
                if (imgFile) {
                  e.preventDefault();
                  saveSelection();
                  await uploadAndInsertImage(imgFile, null, lastRangeRef.current);
                  return;
                }
                e.preventDefault();
                const text = e.clipboardData.getData("text/plain");
                document.execCommand("insertText", false, text);
                saveSelection();
                updateCounts();
                pushHistory();
              }}
              className={`w-full min-h-[600px] outline-none ${canvasPaddingClass} ${docMeta.bodyClassName}`}
              style={{
                fontFamily: "Arial, sans-serif",
                fontSize: "16px",
                lineHeight: "1.6",
                color: "#222",
                backgroundColor: docMeta.bodyBackgroundColor || "#ffffff",
              }}
            />
          </div>

          {/* Drag-and-drop overlay indicator */}
          {isDraggingFile && (
            <div className="absolute inset-0 z-40 rounded-md border-2 border-dashed border-blue-500 bg-blue-500/10 pointer-events-none flex items-center justify-center">
              <div className="bg-blue-600 text-white px-4 py-2 rounded-full text-sm font-semibold shadow-lg flex items-center gap-2">
                <Upload className="size-4" />
                {dropTargetImg ? "Drop to replace this image" : "Drop image to upload to R2 & insert"}
              </div>
            </div>
          )}

          {/* ── Selected Block Outline & Reorder Pill ────────────────────── */}
          {!isSourceMode && selectedBlock && blockBox && blockBox.height > 12 && (
            <>
              <div
                className="pointer-events-none absolute border border-dashed border-emerald-500/70 rounded-xs z-10"
                style={{
                  top: blockBox.top,
                  left: blockBox.left,
                  width: blockBox.width,
                  height: blockBox.height,
                }}
              />
              <div
                className="absolute z-20 flex items-center gap-0.5 bg-emerald-700 text-white rounded-md px-1 py-0.5 shadow-md"
                style={{
                  top: Math.max(2, blockBox.top - 28),
                  left: Math.max(2, blockBox.left + blockBox.width - 112),
                }}
                onMouseDown={(e) => e.preventDefault()}
              >
                <button
                  type="button"
                  title="Move Section Up"
                  disabled={!selectedBlock.previousElementSibling}
                  onClick={() => moveBlock(-1)}
                  className="p-1 rounded hover:bg-emerald-600 disabled:opacity-35 cursor-pointer"
                >
                  <ArrowUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  title="Move Section Down"
                  disabled={!selectedBlock.nextElementSibling}
                  onClick={() => moveBlock(1)}
                  className="p-1 rounded hover:bg-emerald-600 disabled:opacity-35 cursor-pointer"
                >
                  <ArrowDown className="size-3.5" />
                </button>
                <button
                  type="button"
                  title="Duplicate Section"
                  onClick={duplicateBlock}
                  className="p-1 rounded hover:bg-emerald-600 cursor-pointer"
                >
                  <Copy className="size-3.5" />
                </button>
                <button
                  type="button"
                  title="Delete Section"
                  onClick={deleteBlock}
                  className="p-1 rounded hover:bg-red-600 cursor-pointer"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </>
          )}

          {/* ── Selected Image Ring, 4 Corner Resize Handles & Floating Toolbar ── */}
          {!isSourceMode && selectedImage && imageBox && (
            <>
              <div
                className="pointer-events-none absolute border-2 border-blue-500 rounded-xs z-20"
                style={{
                  top: imageBox.top,
                  left: imageBox.left,
                  width: imageBox.width,
                  height: imageBox.height,
                }}
              />
              {/* 4 corner resize handles */}
              {(["nw", "ne", "sw", "se"] as const).map((corner) => {
                const top = corner.startsWith("n") ? imageBox.top - 5 : imageBox.top + imageBox.height - 5;
                const left = corner.endsWith("w") ? imageBox.left - 5 : imageBox.left + imageBox.width - 5;
                const cursor = corner === "nw" || corner === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize";
                return (
                  <div
                    key={corner}
                    className={`absolute bg-white border-2 border-blue-600 rounded-full z-30 shadow-xs ${cursor}`}
                    style={{ top, left, width: 10, height: 10 }}
                    title="Drag to resize (hold Shift to unlock aspect ratio)"
                    onMouseDown={startDragResize(corner)}
                  />
                );
              })}

              {/* Live pixel size badge during drag */}
              {resizeBadge && (
                <div
                  className="pointer-events-none absolute z-40 bg-blue-600 text-white text-[11px] font-mono px-2 py-0.5 rounded shadow-md"
                  style={{
                    top: imageBox.top + imageBox.height + 8,
                    left: imageBox.left + Math.max(0, imageBox.width / 2 - 42),
                  }}
                >
                  {resizeBadge.w} × {resizeBadge.h} px
                </div>
              )}

              {/* Floating Image Toolbar (never buried at bottom of email) */}
              <div
                className="absolute z-30 flex items-center gap-0.5 bg-slate-900 text-white rounded-lg px-1.5 py-1 shadow-xl border border-slate-700 whitespace-nowrap"
                style={{
                  top: imageBox.top > 48 ? imageBox.top - 42 : imageBox.top + imageBox.height + 8,
                  left: clampToolbarLeft(imageBox.left, 440),
                }}
                onMouseDown={(e) => {
                  // Allow focusing inputs inside popovers without preventing default
                  const t = e.target as HTMLElement;
                  if (t.tagName !== "INPUT") e.preventDefault();
                }}
              >
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-blue-300 hover:text-white hover:bg-slate-700 gap-1"
                  onClick={() => replaceFileInputRef.current?.click()}
                  title="Upload a new image to replace this one"
                >
                  <Upload className="size-3" /> Replace
                </Button>

                {/* Edit Image URL */}
                <Popover open={imgUrlOpen} onOpenChange={setImgUrlOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-slate-200 hover:bg-slate-700"
                      onClick={() => setImgUrlDraft(selectedImage.getAttribute("src") || "")}
                    >
                      URL
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-80 p-3 space-y-2 z-50" side="top">
                    <label className="text-xs font-medium block">Image Source URL</label>
                    <Input value={imgUrlDraft} onChange={(e) => setImgUrlDraft(e.target.value)} placeholder="https://..." className="h-8 text-xs" onKeyDown={(e) => e.key === "Enter" && applyImageUrlEdit()} />
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setImgUrlOpen(false)}>Cancel</Button>
                      <Button size="sm" className="h-7 text-xs" onClick={applyImageUrlEdit}>Update</Button>
                    </div>
                  </PopoverContent>
                </Popover>

                {/* Alt Text */}
                <Popover open={imgAltOpen} onOpenChange={setImgAltOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-slate-200 hover:bg-slate-700"
                      onClick={() => setImgAltDraft(selectedImage.getAttribute("alt") || "")}
                    >
                      Alt
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-72 p-3 space-y-2 z-50" side="top">
                    <label className="text-xs font-medium block">Alt Text (accessibility &amp; blocked-image fallback)</label>
                    <Input value={imgAltDraft} onChange={(e) => setImgAltDraft(e.target.value)} placeholder="Describe this image..." className="h-8 text-xs" onKeyDown={(e) => e.key === "Enter" && applyImageAltEdit()} />
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setImgAltOpen(false)}>Cancel</Button>
                      <Button size="sm" className="h-7 text-xs" onClick={applyImageAltEdit}>Save</Button>
                    </div>
                  </PopoverContent>
                </Popover>

                {/* Image Link */}
                <Popover open={imgLinkOpen} onOpenChange={setImgLinkOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-1.5 text-xs text-slate-200 hover:bg-slate-700"
                      title="Link URL when image is clicked"
                      onClick={() => {
                        const p = selectedImage.parentElement;
                        setImgLinkDraft(p?.tagName === "A" ? p.getAttribute("href") || "" : "");
                      }}
                    >
                      <Link2 className="size-3.5" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-80 p-3 space-y-2 z-50" side="top">
                    <label className="text-xs font-medium block">Click-through Link (blank to remove)</label>
                    <Input value={imgLinkDraft} onChange={(e) => setImgLinkDraft(e.target.value)} placeholder="https://career141.com/..." className="h-8 text-xs" onKeyDown={(e) => e.key === "Enter" && applyImageLinkEdit()} />
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setImgLinkOpen(false)}>Cancel</Button>
                      <Button size="sm" className="h-7 text-xs" onClick={applyImageLinkEdit}>Apply</Button>
                    </div>
                  </PopoverContent>
                </Popover>

                <div className="w-px h-4 bg-slate-700 mx-0.5" />
                {[25, 50, 75, 100].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => resizeImagePct(pct)}
                    className="px-1.5 py-1 text-[11px] rounded hover:bg-slate-700 cursor-pointer"
                  >
                    {pct}%
                  </button>
                ))}
                <button
                  type="button"
                  onClick={resetImageSize}
                  title="Reset to natural image size"
                  className="px-1.5 py-1 text-[11px] text-slate-300 rounded hover:bg-slate-700 cursor-pointer"
                >
                  1:1
                </button>
                <div className="w-px h-4 bg-slate-700 mx-0.5" />
                <button type="button" onClick={() => alignImage("left")} className="p-1 rounded hover:bg-slate-700 cursor-pointer" title="Align Left"><AlignLeft className="size-3" /></button>
                <button type="button" onClick={() => alignImage("center")} className="p-1 rounded hover:bg-slate-700 cursor-pointer" title="Align Center"><AlignCenter className="size-3" /></button>
                <button type="button" onClick={() => alignImage("right")} className="p-1 rounded hover:bg-slate-700 cursor-pointer" title="Align Right"><AlignRight className="size-3" /></button>
                <div className="w-px h-4 bg-slate-700 mx-0.5" />
                <button type="button" onClick={deleteImage} className="p-1 rounded text-red-400 hover:text-red-300 hover:bg-slate-700 cursor-pointer" title="Delete Image">
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </>
          )}

          {/* ── Selected Link / Button Floating Bar ──────────────────────── */}
          {!isSourceMode && !selectedImage && selectedLink && linkBox && (
            <div
              className="absolute z-30 flex items-center gap-1 bg-slate-900 text-white rounded-lg px-2 py-1 shadow-xl border border-slate-700 max-w-[380px]"
              style={{
                top: linkBox.top > 42 ? linkBox.top - 38 : linkBox.top + linkBox.height + 6,
                left: clampToolbarLeft(linkBox.left, 340),
              }}
              onMouseDown={(e) => {
                const t = e.target as HTMLElement;
                if (t.tagName !== "INPUT") e.preventDefault();
              }}
            >
              <Link className="size-3 text-blue-300 shrink-0" />
              <span className="text-[11px] text-slate-200 truncate max-w-[160px]" title={selectedLink.getAttribute("href") || ""}>
                {selectedLink.getAttribute("href") || "(empty link)"}
              </span>

              <Popover open={editLinkOpen} onOpenChange={setEditLinkOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="px-2 py-0.5 text-[11px] font-semibold bg-blue-600 hover:bg-blue-500 rounded cursor-pointer shrink-0"
                  >
                    Edit
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-80 p-3 space-y-2.5 z-50" side="top">
                  <div>
                    <label className="text-xs font-medium block mb-1">Link URL</label>
                    <Input value={editLinkUrl} onChange={(e) => setEditLinkUrl(e.target.value)} placeholder="https://" className="h-8 text-xs" onKeyDown={(e) => e.key === "Enter" && applyExistingLinkEdit()} />
                  </div>
                  {selectedLink.children.length === 0 && (
                    <div>
                      <label className="text-xs font-medium block mb-1">Button / Link Text</label>
                      <Input value={editLinkText} onChange={(e) => setEditLinkText(e.target.value)} className="h-8 text-xs" onKeyDown={(e) => e.key === "Enter" && applyExistingLinkEdit()} />
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-muted-foreground block mb-1">Text Color</label>
                      <div className="flex items-center gap-1">
                        <input type="color" value={editLinkColor || "#000000"} onChange={(e) => setEditLinkColor(e.target.value)} className="w-6 h-6 rounded border cursor-pointer p-0" />
                        <Input value={editLinkColor} onChange={(e) => setEditLinkColor(e.target.value)} placeholder="inherit" className="h-7 text-[11px] font-mono" />
                      </div>
                    </div>
                    <div>
                      <label className="text-[11px] text-muted-foreground block mb-1">Bg Color</label>
                      <div className="flex items-center gap-1">
                        <input type="color" value={editLinkBg || "#01099c"} onChange={(e) => setEditLinkBg(e.target.value)} className="w-6 h-6 rounded border cursor-pointer p-0" />
                        <Input value={editLinkBg} onChange={(e) => setEditLinkBg(e.target.value)} placeholder="none" className="h-7 text-[11px] font-mono" />
                      </div>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input type="checkbox" checked={editLinkNewTab} onChange={(e) => setEditLinkNewTab(e.target.checked)} className="rounded" />
                    Open in new tab
                  </label>
                  <div className="flex justify-end gap-1.5 pt-1">
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEditLinkOpen(false)}>Cancel</Button>
                    <Button size="sm" className="h-7 text-xs" onClick={applyExistingLinkEdit}>Update</Button>
                  </div>
                </PopoverContent>
              </Popover>

              <a
                href={normalizeLinkUrl(selectedLink.getAttribute("href") || "")}
                target="_blank"
                rel="noopener noreferrer"
                className="p-1 rounded hover:bg-slate-700 text-slate-300 hover:text-white shrink-0"
                title="Open link in new tab"
              >
                <ExternalLink className="size-3" />
              </a>
              <button
                type="button"
                onClick={unlinkSelected}
                className="p-1 rounded hover:bg-slate-700 text-red-400 hover:text-red-300 cursor-pointer shrink-0"
                title="Remove link"
              >
                <Unlink className="size-3" />
              </button>
            </div>
          )}
        </div>

        {/* Subtle bottom footer bar */}
        <div className="mt-3 text-xs text-muted-foreground flex items-center gap-3 select-none">
          <span>Words: {words}</span>
          <span>•</span>
          <span>Characters: {chars}</span>
          <span>•</span>
          <span>Size: {formatKb(htmlBytes)}</span>
          {!isSourceMode && (
            <>
              <span>•</span>
              <span className="hidden sm:inline">Tip: Drag &amp; drop images anywhere on the canvas (or onto an existing image to replace it).</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

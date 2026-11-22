import { drawRelation, layoutRelations } from '../utils/relationDrawing';
import { withAssociationClass, type AssociationClass } from '../utils/association';
import { AssociationEditor } from '../components/diagram/AssociationEditor';
import React, { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import * as joint from 'jointjs'
import {
    Plus, Minus, Download, Upload, Save, Image as ImageIcon, Server, Smartphone,
    Link2, FolderOpen, PanelLeft, PanelLeftClose, Users, History,
    Bot, Mic, ShieldAlert, X, Trash2, Maximize2, ArrowLeft, Network, Sparkles, RefreshCw,
    Moon, Sun
} from 'lucide-react';
import { saveAs } from 'file-saver';
import '../styles/DiagramCss.css'
import AudioIAPage from './AudioIAPage'
import ChatBotPanel from '../components/chat/ChatBotPanel'
import ImportImageModal from '../components/IA-Imagen/imagenPage'
import 'jointjs/dist/joint.css'
import type { ActionSuggestion } from '../ai/openaiClient'
import { applyActionToDiagram } from '../ai/openaiClient'
import { ValidationWorkspace } from '../features/validation/components/ValidationWorkspace'
import { parseMethodString } from '../features/validation/live'
import { addActivity, setActiveProjectId, getActiveProjectId, getActivities } from '../utils/collaboration'
import { projectApi } from '../api/projectApi';
import { invitationApi } from '../api/invitationApi';
import { useDispatch } from 'react-redux';
import { fetchSentInvitations, fetchReceivedInvitations } from '../store/invitationSlice';
import socketService from '../services/socketService';
import type { DiagramUpdate } from '../services/socketService';
// import type { RootState } from '../store/store';

type ClassType = {
    id: number;
    name: string;
    x: number;
    y: number;
    displayId: number;
    attributes: string[];
    methods: string[];
    stereotype?: string;
    abstract?: boolean;
    element?: joint.shapes.standard.Rectangle;
};

// Modelo estructurado para guardar/cargar
type UMLAttribute = { name: string; type: string };
type UMLMethod = { name: string; returns: string; returnType?: string };
type UMLClassNode = {
    id: string; // uid estable
    displayId: number;
    name: string;
    position: { x: number; y: number };
    size?: { width: number; height: number };
    attributes: UMLAttribute[];
    methods: UMLMethod[];
    stereotype?: string;
    abstract?: boolean;
};
type UMLRelationType = 'asociacion' | 'herencia' | 'agregacion' | 'composicion';
type UMLRelation = {
    id: string;
    fromDisplayId: number;
    toDisplayId: number;
    type: UMLRelationType;
    originCard?: string;
    destCard?: string;
    verb?: string;
    originRole?: string;
    destRole?: string;
    originNavigable?: boolean;
    destNavigable?: boolean;
    associationClass?: AssociationClass;
};
type DiagramModel = {
    version: 1;
    nextDisplayId: number;
    classes: UMLClassNode[];
    relations: UMLRelation[];
};

type DockPanel = 'validation' | 'collab' | 'activity' | 'audio' | 'chat';
type ToastKind = 'success' | 'error' | 'info';
type ToastItem = { id: number; message: string; kind: ToastKind };

const classCompartments = [
    { tagName: 'text', selector: 'label' },
    { tagName: 'text', selector: 'classTitle' },
    { tagName: 'path', selector: 'classDivider' },
    { tagName: 'text', selector: 'classMembers' }
];

let textMetrics: CanvasRenderingContext2D | null = null;
function measureText(text: string, fontSize = 15, fontFamily = 'monospace', fontWeight = 'bold') {
    textMetrics ??= document.createElement('canvas').getContext('2d');
    if (textMetrics) textMetrics.font = fontWeight + ' ' + fontSize + 'px ' + fontFamily;
    return { width: Math.ceil(textMetrics?.measureText(text).width ?? text.length * fontSize), height: fontSize };
}

/* ---------------------------------------------------------------------------
 * Tema visual compartido de las clases UML
 * Se centraliza aquí para que las clases se vean igual al crearlas, editarlas,
 * importarlas o recibirlas por colaboración.
 * ------------------------------------------------------------------------- */
const CLASS_HEADER_HEIGHT = 38;
const CLASS_MIN_WIDTH = 224;
const CLASS_TITLE_FONT = 'Inter, "Segoe UI", system-ui, sans-serif';
const CLASS_BODY_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const CLASS_COLORS = {
    body: '#ffffff',
    stroke: '#d3dceb',
    strokeSelected: '#6366f1',
    header: '#eef2ff',
    headerAccent: '#4f46e5',
    title: '#1e293b',
    divider: '#dfe6f3',
    members: '#475569',
    badge: '#4f46e5',
    editBg: '#ffffff',
    editStroke: '#c7d2fe',
    editIcon: '#4338ca',
    deleteBg: '#ffffff',
    deleteStroke: '#fecaca',
    deleteIcon: '#dc2626'
};

const DARK_CLASS_COLORS = {
    body: '#172033',
    stroke: '#475569',
    strokeSelected: '#818cf8',
    header: '#222c43',
    headerAccent: '#818cf8',
    title: '#f1f5f9',
    divider: '#334155',
    members: '#cbd5e1',
    badge: '#6366f1',
    editBg: '#1e293b',
    editStroke: '#475569',
    editIcon: '#a5b4fc',
    deleteBg: '#1e293b',
    deleteStroke: '#7f1d1d',
    deleteIcon: '#f87171'
};

function getClassColors() {
    return document.documentElement.dataset.theme === 'dark' ? DARK_CLASS_COLORS : CLASS_COLORS;
}

function buildClassMarkup(width: number, includeButtons: boolean) {
    const colors = getClassColors();
    const markup: any[] = [
        { tagName: 'rect', selector: 'body' },
        { tagName: 'rect', selector: 'classHeader' },
        ...classCompartments,
        { tagName: 'rect', selector: 'idBg' },
        { tagName: 'text', selector: 'idBadge' }
    ];
    if (includeButtons) {
        markup.push({
            tagName: 'g',
            children: [
                {
                    tagName: 'rect', selector: 'editBg', className: 'edit-btn',
                    attributes: { class: 'edit-btn', x: width - 60, y: 9, width: 22, height: 22, rx: 6, ry: 6, fill: colors.editBg, stroke: colors.editStroke, strokeWidth: 1, cursor: 'pointer' }
                },
                {
                    tagName: 'path', selector: 'editIcon', className: 'edit-btn',
                    attributes: { class: 'edit-btn', cursor: 'pointer' }
                },
                {
                    tagName: 'rect', selector: 'deleteBg', className: 'delete-btn',
                    attributes: { class: 'delete-btn', x: width - 32, y: 9, width: 22, height: 22, rx: 6, ry: 6, fill: colors.deleteBg, stroke: colors.deleteStroke, strokeWidth: 1, cursor: 'pointer' }
                },
                {
                    tagName: 'path', selector: 'deleteIcon', className: 'delete-btn',
                    attributes: { class: 'delete-btn', cursor: 'pointer' }
                }
            ]
        });
    }
    return markup;
}

function buildClassAttrs(name: string, displayId: number, members: string[], width: number) {
    const colors = getClassColors();
    return {
        body: {
            fill: colors.body,
            stroke: colors.stroke,
            strokeWidth: 1.5,
            rx: 10,
            ry: 10,
            filter: { name: 'dropShadow' as const, args: { dx: 0, dy: 4, blur: 8, color: '#0f172a', opacity: 0.1 } }
        },
        classHeader: {
            x: 0, y: 0, width, height: CLASS_HEADER_HEIGHT,
            fill: colors.header, stroke: 'none', rx: 10, ry: 10
        },
        label: { display: 'none' },
        classTitle: {
            text: name, x: width / 2, y: 24, textAnchor: 'middle',
            fontSize: 13, fontWeight: '700', fill: colors.title, fontFamily: CLASS_TITLE_FONT
        },
        classDivider: {
            d: `M 0 ${CLASS_HEADER_HEIGHT} H ${width}`,
            stroke: colors.divider, strokeWidth: 1
        },
        classMembers: {
            text: members.join('\n'), x: 14, y: CLASS_HEADER_HEIGHT + 22,
            fontSize: 12, lineHeight: 17, fill: colors.members, fontFamily: CLASS_BODY_FONT
        },
        idBg: { x: 10, y: 10, width: 24, height: 18, fill: colors.badge, rx: 5, ry: 5 },
        idBadge: {
            text: String(displayId), x: 22, y: 23, fontSize: 11, fontWeight: '700',
            fill: '#ffffff', textAnchor: 'middle', fontFamily: CLASS_TITLE_FONT
        },
        editIcon: {
            d: `M ${width - 53} 23 L ${width - 46} 16 L ${width - 43} 19 L ${width - 50} 26 Z M ${width - 52} 26 L ${width - 48} 25 L ${width - 53} 27 Z`,
            fill: 'none',
            stroke: colors.editIcon,
            strokeWidth: 1.6,
            strokeLinecap: 'round',
            strokeLinejoin: 'round'
        },
        deleteIcon: {
            d: `M ${width - 26} 16 L ${width - 16} 26 M ${width - 16} 16 L ${width - 26} 26`,
            fill: 'none',
            stroke: colors.deleteIcon,
            strokeWidth: 1.8,
            strokeLinecap: 'round'
        }
    };
}

function classNodeHeight(members: number) {
    return Math.max(112, CLASS_HEADER_HEIGHT + 26 + Math.max(1, members) * 17);
}

const ConnectedDiagramPage: React.FC = () => {
    const navigate = useNavigate();
    const { projectId } = useParams<{ projectId: string }>();
    const dispatch = useDispatch();
    const diagramaRef = useRef<HTMLDivElement>(null);
    const [graph, setGraph] = useState<joint.dia.Graph | null>(null);
    const [paper, setPaper] = useState<joint.dia.Paper | null>(null);
    // Refs to avoid stale closures in socket handlers
    const applyServerUpdate = useRef<(update: unknown) => void>(() => {});
    const graphRef = useRef<joint.dia.Graph | null>(null);
    const paperRef = useRef<joint.dia.Paper | null>(null);
    const [scale, setScale] = useState<number>(1);
    const [classes, setClasses] = useState<ClassType[]>([]);
    const [relations, setRelations] = useState<UMLRelation[]>([]);
    const [dock, setDock] = useState<DockPanel | null>(null);
    const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
    const [theme, setTheme] = useState<'light' | 'dark'>(() => (
        localStorage.getItem('diagram-theme') === 'dark' ? 'dark' : 'light'
    ));
    const [projectTitle, setProjectTitle] = useState<string>('');
    const [toasts, setToasts] = useState<ToastItem[]>([]);
    const [validationSummary, setValidationSummary] = useState({ total: 0, errors: 0, warnings: 0 });
    const notify = (message: string, kind: ToastKind = 'info') => {
        const id = Date.now() + Math.random();
        setToasts(prev => [...prev, { id, message, kind }]);
        window.setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 4200);
    };
    const toggleDock = (panel: DockPanel) => setDock(current => current === panel ? null : panel);
    const dismissToast = (id: number) => setToasts(prev => prev.filter(t => t.id !== id));
    const [collabDraft, setCollabDraft] = useState<{ name: string; email: string; role: 'editor' | 'vista' }>({ name: '', email: '', role: 'editor' });
    // Colaboradores desde el backend (sincronizados)
    type ServerCollab = { userId: number; name: string; email: string; role: 'editor' | 'vista'; isCreator?: boolean };
    const [serverCollabs, setServerCollabs] = useState<ServerCollab[]>([]);
    // Control de permisos del usuario actual
    const [isOwner, setIsOwner] = useState<boolean>(false);
    const [myRole, setMyRole] = useState<'creador' | 'editor' | 'vista' | ''>('');
    const [activities, setActivities] = useState(() => {
        const pid = getActiveProjectId();
        return pid ? getActivities(pid) : [];
    });
    const [showImportImageModal, setShowImportImageModal] = useState(false);

    // Handlers para el modal de importar imagen
    const handleUploadImage = (file: File) => {
        // Aquí puedes implementar la lógica para procesar la imagen
        console.log('Imagen subida:', file.name);
        notify(`Imagen subida: ${file.name}`, 'success');
        // TODO: Implementar procesamiento de imagen (OCR, conversión a diagrama, etc.)
    };

    const handleAnalyzeImageWithAI = async (file: File, result?: any) => {
        console.log('Analizando imagen con IA:', file.name);
        try {
            if (!graph || !paper) {
                notify('El lienzo del diagrama aún no está listo. Intenta nuevamente.', 'error');
                return;
            }

            // Si el modal nos envía el JSON/Modelo, úsalo para pintar automáticamente
            const pInst = paper;
            const gInst = graph;

            applyingRemoteRef.current = true;
            try { pInst.freeze(); } catch { }

            let incoming: any = result;
            if (typeof incoming === 'string') {
                try { incoming = JSON.parse(incoming); } catch { /* ignore */ }
            }

            if (incoming && Array.isArray(incoming.classes)) {
                // Modelo estructurado
                const showButtons = roleRef.current === 'creador' || roleRef.current === 'editor';
                renderFromModel(incoming as DiagramModel, gInst, showButtons);
                // Broadcast to collaborators
                const pidNum = projectId ? Number(projectId) : Number(getActiveProjectId() || 0);
                if (pidNum) {
                    try { if (socketService.isConnected() && !socketService.isInProject(pidNum)) socketService.joinProject(pidNum); } catch { }
                    const payload: DiagramUpdate = {
                        projectId: pidNum,
                        userId: Number(localStorage.getItem('userId') || 0),
                        diagramData: incoming,
                        changeType: 'import',
                        elementId: undefined,
                        timestamp: new Date().toISOString()
                    };
                    socketService.sendDiagramUpdate(payload);
                    const selfId = Number(localStorage.getItem('userId') || 0);
                    const selfName = getUserDisplay(selfId);
                    addActivity(String(pidNum), { type: 'note', message: `${selfName} importó un diagrama con IA`, byUserId: selfId, byName: selfName });
                    setActivities(getActivities(String(pidNum)));
                    scheduleAutoSave();
                }
            } else if (incoming && typeof incoming === 'object') {
                // Posible JSON de joint.js (cells)
                const normalized = normalizeDiagramJSON(incoming);
                try { gInst.fromJSON(normalized); } catch { }
                rebuildStateFromGraph(gInst);
                // Broadcast as structured model after rebuilding
                const pidNum = projectId ? Number(projectId) : Number(getActiveProjectId() || 0);
                if (pidNum) {
                    try { if (socketService.isConnected() && !socketService.isInProject(pidNum)) socketService.joinProject(pidNum); } catch { }
                    const model = buildModelFromCurrent();
                    const payload: DiagramUpdate = {
                        projectId: pidNum,
                        userId: Number(localStorage.getItem('userId') || 0),
                        diagramData: model,
                        changeType: 'import',
                        elementId: undefined,
                        timestamp: new Date().toISOString()
                    };
                    socketService.sendDiagramUpdate(payload);
                    const selfId = Number(localStorage.getItem('userId') || 0);
                    const selfName = getUserDisplay(selfId);
                    addActivity(String(pidNum), { type: 'note', message: `${selfName} importó un diagrama con IA`, byUserId: selfId, byName: selfName });
                    setActivities(getActivities(String(pidNum)));
                    scheduleAutoSave();
                }
            } else {
                console.warn('Resultado de IA no reconocido, no se realizaron cambios.');
            }

            setTimeout(() => {
                try {
                    pInst.unfreeze();
                    const els = gInst.getElements();
                    els.forEach(el => { const v = pInst.findViewByModel(el); if (v) v.update(); });
                } catch { }
                applyingRemoteRef.current = false;
            }, 150);

            // Cerrar el modal si sigue abierto
            setShowImportImageModal(false);
        } catch (error) {
            console.error('Error al aplicar resultado de IA:', error);
            notify('No se pudo analizar la imagen con IA. Revisa la consola para más detalles.', 'error');
            try { paper?.unfreeze(); } catch { }
            applyingRemoteRef.current = false;
        }
    };

    // Helper para mostrar etiqueta de usuario (preferir correo sobre nombre/ID)
    const getUserDisplay = (userId?: number) => {
        // Si no tenemos ID, intenta usar el usuario local (puede ser yo mismo)
        try {
            const meRaw = localStorage.getItem('user');
            if (meRaw) {
                const me = JSON.parse(meRaw);
                const myEmail = me?.correo || me?.email;
                if (!userId && myEmail) return String(myEmail);
                if (me?.id === userId) return String(myEmail || me?.nombre || me?.name || me?.username || 'Usuario');
            }
        } catch { }
        if (typeof userId === 'number') {
            const found = serverCollabs.find(c => c.userId === userId);
            if (found) return String(found.email || found.name || 'Usuario');
        }
        return 'Usuario';
    };
    // Ref reactivo para consultar rol actual dentro de closures (paper.interactive)
    const roleRef = useRef(myRole);
    useEffect(() => { roleRef.current = myRole; }, [myRole]);
    useEffect(() => {
        document.documentElement.dataset.theme = theme;
        localStorage.setItem('diagram-theme', theme);
    }, [theme]);
    useEffect(() => {
        classes.forEach(cls => {
            if (!cls.element) return;
            const size = cls.element.size();
            const members = [...cls.attributes, ...cls.methods];
            cls.element.attr(buildClassAttrs(cls.name, cls.displayId, members, size.width));
            (cls.element as any).markup = buildClassMarkup(size.width, myRole === 'creador' || myRole === 'editor');
        });
    }, [theme, myRole, classes, paper]);
    // para evitar cargar dos veces desde servidor
    const loadedFromServerRef = useRef<boolean>(false);
    // debounce ref para emisiones de movimiento
    const moveDebounceRef = useRef<number | null>(null);
    // flag para evitar emitir create_relation duplicado desde onAdd
    const creatingLinkRef = useRef<boolean>(false);
    // flag para suprimir emisión de eventos de borrado de relación durante borrado en cascada
    const suppressLinkEmitRef = useRef<boolean>(false);
    // (se mueve la lógica de autosave más abajo, después de declarar nextNumber)

    // Modal para editar clase
    const [editModal, setEditModal] = useState<{
        visible: boolean;
        element: any;
        title: string;
        attributesArr: { name: string; type: string }[];
        methodsArr: { name: string; returns: string }[];
        stereotype: string;
        abstract: boolean;
    }>({ visible: false, element: null, title: '', attributesArr: [], methodsArr: [], stereotype: '', abstract: false });

    // Relación por número de clase (más dinámico)
    const [originNum, setOriginNum] = useState<string>('');
    const [destNum, setDestNum] = useState<string>('');
    const [nextNumber, setNextNumber] = useState<number>(1);
    // Relación UML tipo
    const [relationType, setRelationType] = useState<string>('asociacion');
    // Cardinalidades y etiqueta de relación
    const [originCard, setOriginCard] = useState<string>('1..*');
    const [destCard, setDestCard] = useState<string>('1..*');
    const [relationVerb, setRelationVerb] = useState<string>('Pertenecen');

    // --- Autosave y referencias reactivas (deben declararse después de nextNumber) ---
    const saveDebounceRef = useRef<number | null>(null);
    const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
    const [savedRevision, setSavedRevision] = useState(0);
    const classesRef = useRef<ClassType[]>(classes);
    const [editingRelation, setEditingRelation] = useState<string | null>(null);
    const relationsRef = useRef<UMLRelation[]>(relations);
    const nextNumberRef = useRef<number>(nextNumber);
    // Flag para evitar eco/loops cuando aplicamos cambios remotos
    const applyingRemoteRef = useRef<boolean>(false);
    useEffect(() => { classesRef.current = classes; }, [classes]);
    useEffect(() => { relationsRef.current = relations; }, [relations]);
    useEffect(() => { nextNumberRef.current = nextNumber; }, [nextNumber]);

    useEffect(() => {
        if (!graph) return;
        const layout = () => layoutRelations(graph, relations, myRole === 'creador' || myRole === 'editor');
        layout();
        let frame = 0;
        const dirty = new Set<number>();
        const moved = (element: joint.dia.Element) => {
            dirty.add(Number(element.attr('idBadge/text')));
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = 0;
                const affected = relations.filter(r => dirty.has(r.fromDisplayId) || dirty.has(r.toDisplayId));
                layoutRelations(graph, affected, myRole === 'creador' || myRole === 'editor', false);
                dirty.clear();
            });
        };
        (graph as any).on('change:position change:size', moved);
        return () => { cancelAnimationFrame(frame); (graph as any).off('change:position change:size', moved); };
    }, [graph, relations, myRole]);

    useEffect(() => {
        const includeButtons = roleRef.current === 'creador' || roleRef.current === 'editor';
        for (const cls of classes) {
            const element = cls.element;
            if (!element) continue;
            const members = [...cls.attributes, ...cls.methods];
            const { width, height } = element.size();
            const neededWidth = Math.max(CLASS_MIN_WIDTH, width,
                measureText(cls.name, 13, CLASS_TITLE_FONT, '700').width + 96,
                ...members.map(line => measureText(line, 12, CLASS_BODY_FONT, 'normal').width + 30));
            const neededHeight = Math.max(height, classNodeHeight(members.length));
            if (neededWidth !== width || neededHeight !== height) {
                element.resize(neededWidth, neededHeight);
                (element as any).markup = buildClassMarkup(neededWidth, includeButtons);
            }
            element.attr(buildClassAttrs(cls.name, cls.displayId, members, neededWidth));
        }
    }, [classes]);

    const buildModelForAutosave = (): DiagramModel => {
        const classesNodes: UMLClassNode[] = classesRef.current.map(c => {
            let size: { width: number; height: number } | undefined = undefined;
            try {
                if (c.element && (c.element as any).size) {
                    const s = (c.element as any).size();
                    size = { width: s.width, height: s.height };
                }
            } catch { }
            return {
                id: `c-${c.displayId}`,
                displayId: c.displayId,
                name: c.name,
                position: { x: c.x, y: c.y },
                size,
                attributes: c.attributes.map(line => {
                    const [n, ...rest] = line.split(':');
                    return { name: (n || '').trim(), type: (rest.join(':') || '').trim() };
                }),
                methods: c.methods.map(parseMethodString),
                ...(c.stereotype ? { stereotype: c.stereotype } : {}),
                ...(c.abstract !== undefined ? { abstract: c.abstract } : {})
            };
        });
        return {
            version: 1,
            nextDisplayId: nextNumberRef.current,
            classes: classesNodes,
            relations: relationsRef.current
        };
    };

    const persistProjectDiagram = (id: number, diagram: DiagramModel) => {
        // Share the queue with the manual save so a slower request cannot overwrite a newer edit.
        const save = saveQueue.current.then(() => projectApi.updateProjectDiagram(id, diagram));
        saveQueue.current = save.catch(() => {});
        return save;
    };

    const cancelAutoSave = () => {
        if (saveDebounceRef.current === null) return;
        window.clearTimeout(saveDebounceRef.current);
        saveDebounceRef.current = null;
    };

    const flushAutoSave = (id: number) => {
        if (saveDebounceRef.current === null) return;
        cancelAutoSave();
        const graphAtSave = graphRef.current;
        void persistProjectDiagram(id, buildModelForAutosave()).then(() => {
            if (graphAtSave && graphRef.current === graphAtSave) setSavedRevision(current => current + 1);
        }).catch(error => {
            console.error('Error guardando el diagrama:', error);
            if (graphAtSave && graphRef.current === graphAtSave) {
                notify('No se pudo guardar el cambio. Usa Guardar para volver a intentarlo.', 'error');
            }
        });
    };

    const scheduleAutoSave = () => {
        if (!loadedFromServerRef.current || (roleRef.current !== 'creador' && roleRef.current !== 'editor')) return;
        const id = Number(projectId);
        if (!Number.isSafeInteger(id) || id <= 0) return;
        cancelAutoSave();
        saveDebounceRef.current = window.setTimeout(() => flushAutoSave(id), 900);
    };

    // Resaltar clases cuando se escribe el número de origen/destino
    useEffect(() => {
        classes.forEach(cls => {
            const isOrigin = originNum && Number(originNum) === cls.displayId;
            const isDest = destNum && Number(destNum) === cls.displayId;
            if (cls.element) {
                cls.element.attr('body/stroke', isOrigin || isDest ? CLASS_COLORS.strokeSelected : CLASS_COLORS.stroke);
                cls.element.attr('body/strokeWidth', isOrigin || isDest ? 2.5 : 1.5);
            }
        });
    }, [originNum, destNum, classes]);

    useEffect(() => {
        if (!diagramaRef.current) return;
        const g = new joint.dia.Graph();
        const paperInstance = new joint.dia.Paper({
            el: diagramaRef.current,
            model: g,
            width: '100%',
            height: '100%',
            gridSize: 10,
            drawGrid: { name: 'dot', args: { color: '#d3dceb', thickness: 1.2 } },
            background: { color: '#fbfcff' },
            // Interactividad dependiente del rol: vista = solo lectura
            interactive: function (this: any) {
                const canEdit = roleRef.current === 'creador' || roleRef.current === 'editor';
                if (!canEdit) return false;
                // Habilitar movimientos/edición estándar cuando se puede editar
                return {
                    elementMove: true,
                    linkMove: true,
                    labelMove: true,
                    arrowheadMove: true,
                    vertexAdd: true,
                    vertexMove: true,
                    vertexRemove: true
                } as any;
            },
        });

        setGraph(g);
        setPaper(paperInstance);
        graphRef.current = g;
        paperRef.current = paperInstance;

        // connect socket if token available
        try {
            const token = localStorage.getItem('token');
            if (token) {
                console.log('Inicializando conexión WebSocket...');
                socketService.connect(token);

                // Join immediately if already connected (navigation from another page)
                if (projectId && socketService.isConnected()) {
                    console.log('Socket ya conectado, uniéndose al proyecto...');
                    socketService.joinProject(Number(projectId));
                }

                // also join on future connects (first time or reconnects)
                const onConnect = () => {
                    console.log('Socket conectado, uniéndose al proyecto:', projectId);
                    if (projectId) {
                        setTimeout(() => {
                            socketService.joinProject(Number(projectId));
                        }, 100); // Small delay to ensure connection is stable
                    }
                };

                socketService.on('connect', onConnect);

                // Handle connection errors
                socketService.on('connect_error', (error: any) => {
                    console.error('Error de conexión WebSocket:', error);
                });

                // Handle project join confirmation
                socketService.on('joined-project', (joinedProjectId: number) => {
                    console.log('Confirmación: Unido al proyecto', joinedProjectId);
                });

                // Notificar en actividades cuando un usuario entra o sale del proyecto
                socketService.on('user-joined', (payload: any) => {
                    try {
                        const pid = projectId ? Number(projectId) : undefined;
                        if (!pid) return;
                        if (payload?.projectId && payload.projectId !== pid) return;
                        const selfId = Number(localStorage.getItem('userId') || 0);
                        if (payload?.userId === selfId) return; // no registrar mi propio ingreso
                        const display = payload?.email || payload?.userEmail || payload?.correo || payload?.name || payload?.userName || getUserDisplay(payload?.userId);
                        addActivity(String(pid), { type: 'user_joined', message: `${display} se unió al proyecto`, byUserId: payload?.userId, byName: display });
                        setActivities(getActivities(String(pid)));
                    } catch { }
                });
                socketService.on('user-left', (payload: any) => {
                    try {
                        const pid = projectId ? Number(projectId) : undefined;
                        if (!pid) return;
                        if (payload?.projectId && payload.projectId !== pid) return;
                        const selfId = Number(localStorage.getItem('userId') || 0);
                        if (payload?.userId === selfId) return; // no registrar mi propia salida
                        const display = payload?.email || payload?.userEmail || payload?.correo || payload?.name || payload?.userName || getUserDisplay(payload?.userId);
                        addActivity(String(pid), { type: 'user_left', message: `${display} salió del proyecto`, byUserId: payload?.userId, byName: display });
                        setActivities(getActivities(String(pid)));
                    } catch { }
                });

                // clean listener on unmount
                (paperInstance as any).__socketOnConnect = onConnect;
            } else {
                console.warn('No hay token disponible para conectar WebSocket');
            }
        } catch (err) {
            console.error('Error inicializando WebSocket:', err);
        }

        paperInstance.on('element:pointerclick', function (cellView: any, evt: any) {
            const target = evt.target as any;
            const isEdit = !!(
                target?.classList?.contains('edit-btn') ||
                (target?.closest && target.closest('.edit-btn'))
            );
            const isDelete = !!(
                target?.classList?.contains('delete-btn') ||
                (target?.closest && target.closest('.delete-btn'))
            );

            if (isEdit) {
                if (!(roleRef.current === 'creador' || roleRef.current === 'editor')) return;
                // Abrir modal edición
                const element = cellView.model;
                const cls = classesRef.current.find(candidate => candidate.element === element);
                const titleFromAttrs = element.attr('classTitle/text') as string | undefined;
                const membersFromAttrs = element.attr('classMembers/text') as string | undefined;
                const legacyLabel = element.attr('label/text') as string | undefined;

                let nombreActual = cls?.name || (titleFromAttrs || '').trim();
                let atributosActual: { name: string; type: string }[] = [];
                let metodosActual: { name: string; returns: string }[] = [];

                if (cls) {
                    atributosActual = cls.attributes.map((line: string) => {
                        const [n, ...rest] = line.split(':');
                        return { name: (n || '').trim(), type: (rest.join(':') || '').trim() };
                    }).filter(item => item.name);
                    metodosActual = cls.methods.map((line: string) => {
                        const namePart = line.replace(/\(.*\)/, '').trim();
                        const name = namePart.split(':')[0].trim();
                        const returns = (line.includes(':') ? line.split(':').slice(1).join(':') : 'void').trim();
                        return { name, returns };
                    }).filter(item => item.name);
                } else {
                    const memberLines = membersFromAttrs
                        ? membersFromAttrs.split('\n').map(line => line.trim()).filter(Boolean)
                        : [];
                    for (const line of memberLines) {
                        if (/\w+\s*\(.*\)\s*(?::\s*.*)?$/.test(line)) {
                            const namePart = line.replace(/\(.*\)/, '').trim();
                            metodosActual.push({
                                name: namePart.split(':')[0].trim(),
                                returns: line.includes(':') ? line.split(':').slice(1).join(':').trim() : 'void'
                            });
                        } else if (line.includes(':')) {
                            const [n, ...rest] = line.split(':');
                            atributosActual.push({ name: n.trim(), type: rest.join(':').trim() || 'Any' });
                        }
                    }

                    if (legacyLabel) {
                        const partes = legacyLabel.split('-----------------------');
                        if (!nombreActual) nombreActual = (partes[0] || '').trim();
                        const attrsLines = (partes[1] || '').split('\n').map(line => line.trim()).filter(Boolean);
                        const methodsLines = (partes[2] || '').split('\n').map(line => line.trim()).filter(Boolean);
                        if (!atributosActual.length) {
                            atributosActual = attrsLines.map((line: string) => {
                                const [n, ...rest] = line.split(':');
                                return { name: (n || '').trim(), type: (rest.join(':') || 'Any').trim() };
                            }).filter(item => item.name);
                        }
                        if (!metodosActual.length) {
                            metodosActual = methodsLines.map((line: string) => {
                                const namePart = line.replace(/\(.*\)/, '').trim();
                                return {
                                    name: namePart.split(':')[0].trim(),
                                    returns: (line.includes(':') ? line.split(':').slice(1).join(':') : 'void').trim()
                                };
                            }).filter(item => item.name);
                        }
                    }
                }

                setEditModal({
                    visible: true,
                    element,
                    title: nombreActual,
                    attributesArr: atributosActual,
                    methodsArr: metodosActual,
                    stereotype: cls?.stereotype || '',
                    abstract: cls?.abstract || false
                });
            }
            if (isDelete) {
                if (!(roleRef.current === 'creador' || roleRef.current === 'editor')) return;
                // Elimina del graph y estado
                cellView.model.remove();
                // quitar clase
                let removedDisplayId: number | null = null;
                setClasses(current => {
                    const cls = current.find(c => c.element === cellView.model);
                    removedDisplayId = cls?.displayId ?? null;
                    return current.filter(c => c.element !== cellView.model);
                });
                // quitar relaciones asociadas y links del graph
                if (removedDisplayId != null && graph) {
                    setRelations(prev => prev.filter(r => r.fromDisplayId !== removedDisplayId && r.toDisplayId !== removedDisplayId));
                    try {
                        // Evitar que los remove() de links disparen emisión de delete_relation
                        suppressLinkEmitRef.current = true;
                        const links = (graph as any).getLinks ? (graph as any).getLinks() : [];
                        links.forEach((l: any) => {
                            const sId = l.get('source')?.id;
                            const tId = l.get('target')?.id;
                            const elIds = [sId, tId];
                            const belongs = classes.some(c => c.element && elIds.includes((c.element as any).id) && (c.displayId === removedDisplayId));
                            if (belongs) l.remove();
                        });
                        suppressLinkEmitRef.current = false;
                    } catch { }
                }
                setEditModal(editModal => ({ ...editModal, visible: false }));
                scheduleAutoSave();
                // No emitir aquí para evitar duplicado; onRemove (element) ya emite delete_element
            }
        });
        // Broadcast selection when user starts interacting
        paperInstance.on('element:pointerdown', function (cellView: any) {
            try {
                const pid = projectId ? Number(projectId) : undefined;
                if (!pid) return;
                const cls = classesRef.current.find(c => c.element === cellView.model);
                const displayId = cls?.displayId;
                if (displayId !== undefined) {
                    socketService.sendElementSelect({ projectId: pid, elementId: displayId, elementType: 'class' });
                }
            } catch { }
        });

        // Handle clicks on relation delete buttons
        paperInstance.on('link:pointerclick', function (linkView: any, evt: any) {
            const target = evt.target as Element;
            const isDeleteRelation = !!(target && (target as Element).closest && (target as Element).closest('.delete-relation-btn'));

            if (!isDeleteRelation && roleRef.current !== 'vista' && relationsRef.current.some(r => r.id === String(linkView.model.id) && r.type === 'asociacion')) {
                setEditingRelation(String(linkView.model.id));
            }
            if (isDeleteRelation) {
                // Verificar permisos
                if (!(roleRef.current === 'creador' || roleRef.current === 'editor')) return;

                const link = linkView.model;
                const sourceElement = link.getSourceElement();
                const targetElement = link.getTargetElement();

                if (sourceElement && targetElement) {
                    try {
                        // Encontrar las clases correspondientes
                        const sourceClass = classesRef.current.find(c => c.element === sourceElement);
                        const targetClass = classesRef.current.find(c => c.element === targetElement);

                        if (sourceClass && targetClass) {
                            // Eliminar del graph
                            suppressLinkEmitRef.current = true;
                            link.remove();
                            suppressLinkEmitRef.current = false;

                            // Eliminar del estado de relaciones
                            setRelations(prev => prev.filter(r => r.id !== String(link.id)));
                            scheduleAutoSave();

                            // Registrar actividad y broadcast
                            const pidNum = projectId ? Number(projectId) : Number(getActiveProjectId() || 0);
                            if (pidNum) {
                                const selfId = Number(localStorage.getItem('userId') || 0);
                                const selfName = getUserDisplay(selfId);
                                addActivity(String(pidNum), {
                                    type: 'delete_relation',
                                    message: `${selfName} eliminó relación entre #${sourceClass.displayId} (${sourceClass.name}) y #${targetClass.displayId} (${targetClass.name})`,
                                    byUserId: selfId,
                                    byName: selfName
                                });
                                setActivities(getActivities(String(pidNum)));

                                try {
                                    const selfId = Number(localStorage.getItem('userId') || 0);
                                    const payload = {
                                        projectId: pidNum,
                                        userId: selfId,
                                        diagramData: {
                                            fromDisplayId: sourceClass.displayId,
                                            toDisplayId: targetClass.displayId,
                                            relationId: String(link.id),
                                            fromName: sourceClass.name,
                                            toName: targetClass.name
                                        },
                                        changeType: 'delete_relation',
                                        elementId: `${sourceClass.displayId}-${targetClass.displayId}`,
                                        timestamp: new Date().toISOString()
                                    };
                                    socketService.sendDiagramUpdate(payload);
                                } catch { }
                            }
                        }
                    } catch (error) {
                        console.error('Error eliminando relación:', error);
                    }
                }
            }
        });

        // Listen for remote diagram updates
        const receiveDiagramUpdate = (data: any) => {
            try {
                console.log('Received diagram update:', data);
                if (!data) {
                    console.log('No data in update');
                    return;
                }
                // Use refs to avoid stale state in closure
                const gInst = graphRef.current;
                const pInst = paperRef.current;
                if (!gInst || !pInst) {
                    console.log('Graph or paper not available yet');
                    return;
                }

                // Ignore updates from ourselves
                const currentUserId = Number(localStorage.getItem('userId') || 0);
                if (data.userId === currentUserId) {
                    console.log('Ignoring update from self');
                    return;
                }

                // If update comes from other user, render model
                const incoming = data.diagramData;
                if (!incoming) {
                    console.log('No diagram data in update');
                    return;
                }

                // If it's our project
                const pid = projectId ? Number(projectId) : undefined;
                if (pid && data.projectId === pid) {
                    console.log('Applying remote update for project:', pid, 'changeType:', data.changeType);
                    console.log('Current graph elements count:', gInst.getElements().length);
                    console.log('Incoming data structure:', incoming);
                    // Ignore autosave for rendering (it's for persistence only)
                    if (data.changeType === 'autosave') {
                        return;
                    }

                    // Registrar actividad de cambios remotos con autor y tipo
                    try {
                        const actorName = (data as any)?.userEmail || (data as any)?.email || (data as any)?.userName || getUserDisplay((data as any)?.userId);
                        let msg = '';
                        switch (data.changeType) {
                            case 'move': {
                                const d = incoming as any;
                                if (d && typeof d.displayId === 'number') msg = `movió clase #${d.displayId}`; else msg = 'movió elementos';
                                break;
                            }
                            case 'create_class': {
                                const n = (incoming as any)?.node;
                                msg = n ? `creó clase #${n.displayId} (${n.name || 'Clase'})` : 'creó una clase';
                                break;
                            }
                            case 'create_relation': {
                                const r = (incoming as any)?.relation;
                                msg = r ? `creó relación ${r.type || ''} #${r.fromDisplayId}→#${r.toDisplayId}` : 'creó una relación';
                                break;
                            }
                            case 'delete_relation': {
                                const r = incoming as any;
                                msg = (r && r.fromDisplayId != null && r.toDisplayId != null) ? `eliminó relación #${r.fromDisplayId}↔#${r.toDisplayId}` : 'eliminó una relación';
                                break;
                            }
                            case 'edit_element': {
                                const d = incoming as any;
                                msg = d?.displayId != null ? `editó clase #${d.displayId}${d?.name ? ` (${d.name})` : ''}` : 'editó un elemento';
                                break;
                            }
                            case 'delete_element': {
                                const d = incoming as any;
                                msg = d?.displayId != null ? `eliminó clase #${d.displayId}` : 'eliminó un elemento';
                                break;
                            }
                            case 'import': {
                                msg = 'importó un diagrama';
                                break;
                            }
                            case 'edit_relation': {
                                msg = 'editó una relación';
                                break;
                            }
                            default: {
                                msg = `realizó cambios (${data.changeType || 'desconocido'})`;
                            }
                        }
                        addActivity(String(pid), { type: 'change', message: `${actorName} ${msg}`, byUserId: (data as any)?.userId, byName: actorName });
                        setActivities(getActivities(String(pid)));
                    } catch { }
                    // Fast-path for move updates: only patch positions to avoid total re-render
                    if (data.changeType === 'move' && incoming && typeof incoming === 'object') {
                        try {
                            applyingRemoteRef.current = true;
                            pInst.freeze();
                            // Minimal payload support: { displayId, x, y }
                            if (typeof (incoming as any).displayId === 'number' && typeof (incoming as any).x === 'number' && typeof (incoming as any).y === 'number') {
                                const { displayId, x, y } = incoming as any;
                                const updated: ClassType[] = classesRef.current.map(c => {
                                    if (c.displayId === displayId && c.element) {
                                        try { (c.element as any).position(x, y); } catch { }
                                        return { ...c, x, y };
                                    }
                                    return c;
                                });
                                setClasses(updated);
                            } else if (Array.isArray((incoming as any).classes)) {
                                const posMap = new Map<number, { x: number; y: number }>();
                                (incoming.classes as any[]).forEach((c: any) => {
                                    if (typeof c?.displayId === 'number' && typeof c?.x === 'number' && typeof c?.y === 'number') {
                                        posMap.set(c.displayId, { x: c.x, y: c.y });
                                    }
                                });
                                // Update elements positions directly
                                const updated: ClassType[] = classesRef.current.map(c => {
                                    const u = posMap.get(c.displayId);
                                    if (u && c.element) {
                                        try { (c.element as any).position(u.x, u.y); } catch { }
                                        return { ...c, x: u.x, y: u.y };
                                    }
                                    return c;
                                });
                                setClasses(updated);
                            }
                            setTimeout(() => {
                                try {
                                    pInst.unfreeze();
                                    // ensure views update
                                    gInst.getElements().forEach(el => {
                                        const v = pInst.findViewByModel(el);
                                        v?.update();
                                    });
                                } catch { }
                                applyingRemoteRef.current = false;
                            }, 50);
                        } catch (e) {
                            console.error('Error applying move update:', e);
                            applyingRemoteRef.current = false;
                        }
                        return;
                    }

                    // Fast-path create_class: add only new class if payload matches
                    if (data.changeType === 'create_class' && incoming && typeof incoming === 'object') {
                        try {
                            applyingRemoteRef.current = true;
                            pInst.freeze();
                            if ((incoming as any).node && (incoming as any).node.displayId) {
                                const node = (incoming as any).node as UMLClassNode;
                                const newCls = addClassNode(node, gInst, roleRef.current === 'creador' || roleRef.current === 'editor');
                                setClasses(prev => [...prev, newCls]);
                                setNextNumber(n => Math.max(n, (node.displayId || 0) + 1));
                            }
                        } catch (e) { console.error('Error applying create_class:', e); }
                        finally {
                            try { pInst.unfreeze(); } catch { }
                            applyingRemoteRef.current = false;
                        }
                        return;
                    }
                    if (data.changeType === 'edit_relation' && incoming?.relation) {
                        const updated = incoming.relation as UMLRelation;
                        setRelations(prev => prev.map(r => r.id === updated.id ? updated : r));
                        return;
                    }
                    // Fast-path create_relation: add a single link if possible
                    if (data.changeType === 'create_relation' && incoming && typeof incoming === 'object') {
                        try {
                            applyingRemoteRef.current = true;
                            pInst.freeze();
                            if ((incoming as any).relation && (incoming as any).relation.fromDisplayId) {
                                addRelationLink((incoming as any).relation as UMLRelation, gInst);
                            }
                        } catch (e) { console.error('Error applying create_relation:', e); }
                        finally {
                            try { pInst.unfreeze(); } catch { }
                            applyingRemoteRef.current = false;
                        }
                        return;
                    }
                    // Fast-path delete_relation: remove a single link if provided as minimal payload
                    if (data.changeType === 'delete_relation' && incoming && typeof incoming === 'object') {
                        try {
                            applyingRemoteRef.current = true;
                            pInst.freeze();
                            const { relationId, fromDisplayId, toDisplayId } = incoming;
                            const matches = relationsRef.current.filter(r => r.fromDisplayId === fromDisplayId && r.toDisplayId === toDisplayId);
                            const id = relationId ?? (matches.length === 1 ? matches[0].id : undefined);
                            if (id) {
                                gInst.getCell(id)?.remove();
                                setRelations(prev => prev.filter(r => r.id !== id));
                            }
                        } catch (e) { console.error('Error applying delete_relation:', e); }
                        finally {
                            try { pInst.unfreeze(); } catch { }
                            applyingRemoteRef.current = false;
                        }
                        return;
                    }
                    // Fast-path edit_element: update only one class (label/size)
                    if (data.changeType === 'edit_element' && incoming && typeof incoming === 'object') {
                        try {
                            applyingRemoteRef.current = true;
                            const displayId = (incoming as any).displayId as number | undefined;
                            if (!displayId) return;
                            const name = (incoming as any).name as string | undefined;
                            const attributes = (incoming as any).attributes as UMLAttribute[] | undefined;
                            const methods = (incoming as any).methods as UMLMethod[] | undefined;
                            const size = (incoming as any).size as { width: number; height: number } | undefined;
                            const cls = classesRef.current.find(c => c.displayId === displayId);
                            if (!cls || !cls.element) return;
                            pInst.freeze();
                            const newName = name ?? cls.name;
                            const newAttrs: UMLAttribute[] = attributes ?? cls.attributes.map(parseAttrString);
                            const newMethods: UMLMethod[] = methods ?? cls.methods.map(parseMethodString);
                            const labelText = toLabelText(newName, newAttrs);
                            let width = size?.width, height = size?.height;
                            if (typeof width !== 'number' || typeof height !== 'number') {
                                const fontSize = 12; const paddingX = 20; const paddingY = 30;
                                const lines = labelText.split('\n');
                                let maxLineWidth = 0; lines.forEach(line => { const m = measureText(line, fontSize); if (m.width > maxLineWidth) maxLineWidth = m.width; });
                                width = Math.max(220, maxLineWidth + paddingX); height = fontSize * lines.length + paddingY;
                            }
                            cls.element.resize(width!, height!);
                            cls.element.attr(buildClassAttrs(newName, displayId, [...newAttrs.map(a => `${a.name}: ${a.type}`), ...newMethods.map(m => `${m.name}(): ${m.returns}`)], width!));
                            (cls.element as any).markup = buildClassMarkup(width!, roleRef.current === 'creador' || roleRef.current === 'editor');
                            clampElementInside(cls.element);
                            // actualizar estado
                            const newAttrsText = newAttrs.map(a => `${a.name}: ${a.type}`);
                            const newMethodsText = newMethods.map(m => `${m.name}(): ${m.returns}`);
                            const stereotype = typeof incoming.stereotype === 'string' ? incoming.stereotype.trim() || undefined : cls.stereotype;
                            const abstract = typeof incoming.abstract === 'boolean' ? incoming.abstract : cls.abstract;
                            setClasses(prev => prev.map(c => c.displayId === displayId
                                ? { ...c, name: newName, attributes: newAttrsText, methods: newMethodsText, stereotype, abstract }
                                : c));
                        } catch (e) { console.error('Error applying edit_element:', e); }
                        finally {
                            try { pInst.unfreeze(); } catch { }
                            applyingRemoteRef.current = false;
                        }
                        return;
                    }
                    // Fast-path delete_element: remove only one class
                    if (data.changeType === 'delete_element' && incoming && typeof incoming === 'object') {
                        try {
                            applyingRemoteRef.current = true;
                            const displayId = (incoming as any).displayId as number | undefined;
                            if (!displayId) return;
                            const cls = classesRef.current.find(c => c.displayId === displayId);
                            if (!cls || !cls.element) return;
                            pInst.freeze();
                            // remove element from graph
                            try { (cls.element as any).remove(); } catch { }
                            // remove links attached to it
                            try {
                                suppressLinkEmitRef.current = true;
                                const links = (gInst as any).getLinks ? (gInst as any).getLinks() : [];
                                const elId = (cls.element as any).id;
                                links.forEach((l: any) => {
                                    const sId = l.get('source')?.id; const tId = l.get('target')?.id;
                                    if (sId === elId || tId === elId) l.remove();
                                });
                                suppressLinkEmitRef.current = false;
                            } catch { }
                            // update state
                            setClasses(prev => prev.filter(c => c.displayId !== displayId));
                            setRelations(prev => prev.filter(r => r.fromDisplayId !== displayId && r.toDisplayId !== displayId));
                        } catch (e) { console.error('Error applying delete_element:', e); }
                        finally {
                            try { pInst.unfreeze(); } catch { }
                            applyingRemoteRef.current = false;
                        }
                        return;
                    }

                    // Set flag to prevent echo/loops
                    applyingRemoteRef.current = true;

                    // Check if it's a structured model with classes array
                    if (incoming && typeof incoming === 'object' && Array.isArray(incoming.classes)) {
                        console.log('Processing structured model with', incoming.classes.length, 'classes');

                        // Force paper to freeze before clearing
                        try {
                            pInst.freeze();
                            console.log('Paper frozen for update');
                        } catch { }

                        // Use renderFromModel for structured data
                        renderFromModel(incoming, gInst, roleRef.current === 'creador' || roleRef.current === 'editor');

                        // Force complete re-render with proper timing
                        setTimeout(() => {
                            try {
                                console.log('Unfreezing paper and forcing update...');
                                pInst.unfreeze();

                                // Force paper to update its view
                                const elements = gInst.getElements();
                                console.log('Elements after render:', elements.length);

                                // Force redraw all elements
                                elements.forEach(element => {
                                    const view = pInst.findViewByModel(element);
                                    if (view) {
                                        view.update();
                                    }
                                });

                                // Force a complete redraw of the paper
                                try {
                                    (pInst as any).dumpViews();
                                    (pInst as any).renderViews();
                                } catch { }

                                console.log('Forced paper update completed');

                            } catch (err) {
                                console.error('Error during paper update:', err);
                            }
                            applyingRemoteRef.current = false;
                        }, 200);

                    } else if (typeof incoming === 'string') {
                        // Try to parse JSON string
                        try {
                            console.log('Parsing JSON string data');
                            const parsedData = JSON.parse(incoming);

                            pInst.freeze();

                            if (Array.isArray(parsedData.classes)) {
                                renderFromModel(parsedData, gInst, roleRef.current === 'creador' || roleRef.current === 'editor');
                            } else {
                                // Fallback to joint.js JSON format
                                gInst.fromJSON(parsedData);
                                rebuildStateFromGraph(gInst);
                            }

                            setTimeout(() => {
                                try {
                                    pInst.unfreeze();

                                    // Force redraw
                                    const elements = gInst.getElements();
                                    elements.forEach(element => {
                                        const view = pInst.findViewByModel(element);
                                        if (view) {
                                            view.update();
                                        }
                                    });
                                } catch { }
                                applyingRemoteRef.current = false;
                            }, 200);

                        } catch (parseErr) {
                            console.error('Error parsing JSON:', parseErr);
                            applyingRemoteRef.current = false;
                        }
                    } else {
                        // Fallback: assume it's joint.js format
                        console.log('Applying diagram as joint.js format (fallback)');
                        try {
                            pInst.freeze();
                            gInst.fromJSON(incoming);
                            rebuildStateFromGraph(gInst);

                            setTimeout(() => {
                                try {
                                    pInst.unfreeze();

                                    // Force redraw all elements
                                    const elements = gInst.getElements();
                                    elements.forEach(element => {
                                        const view = pInst.findViewByModel(element);
                                        if (view) {
                                            view.update();
                                        }
                                    });
                                } catch { }
                                applyingRemoteRef.current = false;
                            }, 200);

                        } catch (err) {
                            console.error('Error applying joint.js format:', err);
                            applyingRemoteRef.current = false;
                        }
                    }
                    // Fast-path create_class: add only new class if payload matches
                    if (data.changeType === 'create_class' && incoming && typeof incoming === 'object') {
                        try {
                            applyingRemoteRef.current = true;
                            pInst.freeze();
                            if ((incoming as any).node && (incoming as any).node.displayId) {
                                const node = (incoming as any).node as UMLClassNode;
                                const newCls = addClassNode(node, gInst, roleRef.current === 'creador' || roleRef.current === 'editor');
                                setClasses(prev => [...prev, newCls]);
                                setNextNumber(n => Math.max(n, (node.displayId || 0) + 1));
                            }
                        } catch (e) { console.error('Error applying create_class:', e); }
                        finally {
                            try { pInst.unfreeze(); } catch { }
                            applyingRemoteRef.current = false;
                        }
                        return;
                    }
                    if (data.changeType === 'edit_relation' && incoming?.relation) {
                        const updated = incoming.relation as UMLRelation;
                        setRelations(prev => prev.map(r => r.id === updated.id ? updated : r));
                        return;
                    }
                    // Fast-path create_relation: add a single link if possible
                    if (data.changeType === 'create_relation' && incoming && typeof incoming === 'object') {
                        try {
                            applyingRemoteRef.current = true;
                            pInst.freeze();
                            if ((incoming as any).relation && (incoming as any).relation.fromDisplayId) {
                                addRelationLink((incoming as any).relation as UMLRelation, gInst);
                            }
                        } catch (e) { console.error('Error applying create_relation:', e); }
                        finally {
                            try { pInst.unfreeze(); } catch { }
                            applyingRemoteRef.current = false;
                        }
                        return;
                    }
                    // Fast-path edit_element: update only one class (label/size)
                    if (data.changeType === 'edit_element' && incoming && typeof incoming === 'object') {
                        try {
                            applyingRemoteRef.current = true;
                            const displayId = (incoming as any).displayId as number | undefined;
                            if (!displayId) return;
                            const name = (incoming as any).name as string | undefined;
                            const attributes = (incoming as any).attributes as UMLAttribute[] | undefined;
                            const methods = (incoming as any).methods as UMLMethod[] | undefined;
                            const size = (incoming as any).size as { width: number; height: number } | undefined;
                            const cls = classesRef.current.find(c => c.displayId === displayId);
                            if (!cls || !cls.element) return;
                            pInst.freeze();
                            const newName = name ?? cls.name;
                            const newAttrs: UMLAttribute[] = attributes ?? cls.attributes.map(parseAttrString);
                            const newMethods: UMLMethod[] = methods ?? cls.methods.map(parseMethodString);
                            const labelText = toLabelText(newName, newAttrs);
                            let width = size?.width, height = size?.height;
                            if (typeof width !== 'number' || typeof height !== 'number') {
                                const fontSize = 12; const paddingX = 20; const paddingY = 30;
                                const lines = labelText.split('\n');
                                let maxLineWidth = 0; lines.forEach(line => { const m = measureText(line, fontSize); if (m.width > maxLineWidth) maxLineWidth = m.width; });
                                width = Math.max(220, maxLineWidth + paddingX); height = fontSize * lines.length + paddingY;
                            }
                            cls.element.resize(width!, height!);
                            cls.element.attr(buildClassAttrs(newName, displayId, [...newAttrs.map(a => `${a.name}: ${a.type}`), ...newMethods.map(m => `${m.name}(): ${m.returns}`)], width!));
                            (cls.element as any).markup = buildClassMarkup(width!, roleRef.current === 'creador' || roleRef.current === 'editor');
                            clampElementInside(cls.element);
                            // actualizar estado
                            const newAttrsText = newAttrs.map(a => `${a.name}: ${a.type}`);
                            const newMethodsText = newMethods.map(m => `${m.name}(): ${m.returns}`);
                            const stereotype = typeof incoming.stereotype === 'string' ? incoming.stereotype.trim() || undefined : cls.stereotype;
                            const abstract = typeof incoming.abstract === 'boolean' ? incoming.abstract : cls.abstract;
                            setClasses(prev => prev.map(c => c.displayId === displayId
                                ? { ...c, name: newName, attributes: newAttrsText, methods: newMethodsText, stereotype, abstract }
                                : c));
                        } catch (e) { console.error('Error applying edit_element:', e); }
                        finally {
                            try { pInst.unfreeze(); } catch { }
                            applyingRemoteRef.current = false;
                        }
                        return;
                    }
                    // Fast-path delete_element: remove only one class
                    if (data.changeType === 'delete_element' && incoming && typeof incoming === 'object') {
                        try {
                            applyingRemoteRef.current = true;
                            const displayId = (incoming as any).displayId as number | undefined;
                            if (!displayId) return;
                            const cls = classesRef.current.find(c => c.displayId === displayId);
                            if (!cls || !cls.element) return;
                            pInst.freeze();
                            // remove element from graph
                            try { (cls.element as any).remove(); } catch { }
                            // remove links attached to it
                            try {
                                suppressLinkEmitRef.current = true;
                                const links = (gInst as any).getLinks ? (gInst as any).getLinks() : [];
                                const elId = (cls.element as any).id;
                                links.forEach((l: any) => {
                                    const sId = l.get('source')?.id; const tId = l.get('target')?.id;
                                    if (sId === elId || tId === elId) l.remove();
                                });
                                suppressLinkEmitRef.current = false;
                            } catch { }
                            // update state
                            setClasses(prev => prev.filter(c => c.displayId !== displayId));
                            setRelations(prev => prev.filter(r => r.fromDisplayId !== displayId && r.toDisplayId !== displayId));
                        } catch (e) { console.error('Error applying delete_element:', e); }
                        finally {
                            try { pInst.unfreeze(); } catch { }
                            applyingRemoteRef.current = false;
                        }
                        return;
                    }
                } else {
                    console.log('Update not for current project, ignoring');
                }
            } catch (err) {
                console.error('Error applying remote diagram update:', err);
                applyingRemoteRef.current = false;
            }
        };
        applyServerUpdate.current = receiveDiagramUpdate;
        socketService.on('diagram-updated', receiveDiagramUpdate);

        // Cursor moved events (optional visualization)
        socketService.on('cursor-moved', () => {
            // TODO: show remote cursors on canvas (future improvement)
        });
        socketService.on('element-selected', (data: any) => {
            try {
                const pid = projectId ? Number(projectId) : undefined;
                if (!pid || data?.elementId == null) return;
                const gInst = graphRef.current;
                if (!gInst) return;
                const cls = classesRef.current.find(c => c.displayId === Number(data.elementId));
                const el = cls?.element;
                if (!el) return;
                const orig = { stroke: el.attr('body/stroke'), width: el.attr('body/strokeWidth') } as any;
                el.attr('body/stroke', CLASS_COLORS.strokeSelected);
                el.attr('body/strokeWidth', 2.5);
                setTimeout(() => {
                    try {
                        el.attr('body/stroke', orig.stroke || CLASS_COLORS.stroke);
                        el.attr('body/strokeWidth', orig.width || 1.5);
                    } catch { }
                }, 300);
            } catch { }
        });

        return () => {
            try {
                console.log('Limpiando conexiones WebSocket...');
                graphRef.current = null;
                paperRef.current = null;

                // Clean up socket event listeners
                const handler = (paperInstance as any).__socketOnConnect;
                if (handler) {
                    socketService.off('connect', handler);
                }

                // Remove all event listeners for this component
                socketService.off('diagram-updated');
                socketService.off('cursor-moved');
                socketService.off('joined-project');
                socketService.off('connect_error');
                socketService.off('user-joined');
                socketService.off('user-left');

                // Leave current project if we're in one
                if (projectId) {
                    socketService.leaveProject(Number(projectId));
                }

                if (moveDebounceRef.current !== null) window.clearTimeout(moveDebounceRef.current);
                // Preserve a local edit if the user switches projects before the debounce expires.
                if (projectId) flushAutoSave(Number(projectId));
            } catch (err) {
                console.error('Error durante cleanup:', err);
            }
        };
    }, []);

    // Utilidades para reconstruir estado a partir del Graph
    const ensureClassMarkup = (element: joint.dia.Element, includeButtons: boolean = true) => {
        try {
            // mantener tamaño actual
            const size = (element as any).size ? (element as any).size() : { width: CLASS_MIN_WIDTH, height: 140 };
            const width = size.width || CLASS_MIN_WIDTH;
            (element as any).markup = buildClassMarkup(width, includeButtons);
        } catch { }
    };

    // Cuando cambia el rol o cargamos el graph/paper, asegúrate de que TODAS las clases existentes
    // tengan los botones de editar/eliminar si el usuario puede editar. Esto arregla el caso donde
    // una clase creada remotamente antes de conocer el rol se renderizó sin botones.
    useEffect(() => {
        if (!graph || !paper) return;
        const canEdit = myRole === 'creador' || myRole === 'editor';
        try {
            paper.freeze();
        } catch { }
        try {
            const elements = (graph as any).getElements ? (graph as any).getElements() : [];
            elements.forEach((el: any) => ensureClassMarkup(el, canEdit));
            // Forzar actualización de las vistas tras reinyectar el markup
            elements.forEach((el: any) => {
                try {
                    const view = paper.findViewByModel(el);
                    view?.update();
                } catch { }
            });
        } catch { }
        try {
            paper.unfreeze();
        } catch { }
    }, [myRole, graph, paper]);

    const rebuildStateFromGraph = (g: joint.dia.Graph) => {
        try {
            const elements = (g as any).getElements ? (g as any).getElements() : [];
            const parsed: ClassType[] = [];
            let maxDisplayId = 0;
            elements.forEach((el: any) => {
                // Solo considerar rectángulos estándar (clases)
                try { ensureClassMarkup(el as any, (myRole === 'creador' || myRole === 'editor')); } catch { }
                const pos = el.position ? el.position() : { x: 0, y: 0 };
                const labelText: string = el.attr ? (el.attr('label/text') as string) : '';
                const parts = (labelText || '').split('-----------------------');
                const title = (parts[0] || '').trim() || 'Clase';
                const attrs = (parts[1] || '')
                    .split('\n')
                    .map(s => s.trim())
                    .filter(Boolean);
                const methods = (parts[2] || '')
                    .split('\n')
                    .map(s => s.trim())
                    .filter(Boolean);
                let displayId = 0;
                try {
                    const idText = el.attr('idBadge/text');
                    displayId = parseInt(String(idText || '0'), 10) || 0;
                } catch {
                    // como fallback, deducir por orden
                    displayId = parsed.length + 1;
                }
                if (displayId > maxDisplayId) maxDisplayId = displayId;
                parsed.push({
                    id: Date.now() + Math.floor(Math.random() * 1000),
                    name: title,
                    x: pos.x,
                    y: pos.y,
                    displayId,
                    attributes: attrs,
                    methods,
                    element: el
                });
            });
            setClasses(parsed);
            setNextNumber(maxDisplayId > 0 ? maxDisplayId + 1 : 1);
        } catch (e) {
            console.error('No se pudo reconstruir el estado desde el diagrama:', e);
        }
    };

    // Normaliza JSON proveniente del backend/import para que cada celda tenga un tipo válido
    const normalizeDiagramJSON = (raw: any) => {
        try {
            const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
            if (!data || !Array.isArray(data.cells)) return data;
            const cells = data.cells.map((cell: any) => {
                if (!cell || typeof cell !== 'object') return cell;
                const isLink = !!(cell.source || cell.target);
                if (!cell.type || typeof cell.type !== 'string') {
                    cell.type = isLink ? 'standard.Link' : 'standard.Rectangle';
                }
                return cell;
            });
            return { ...data, cells };
        } catch {
            return raw;
        }
    };

    // Utilidades de modelo estructurado
    const toLabelText = (name: string, attrs: UMLAttribute[]) => {
        const attrsText = attrs.map(a => `${a.name}: ${a.type || 'Any'}`);
        // Mostrar solo título y atributos
        return `${name}\n-----------------------\n${attrsText.join('\n')}`;
    };

    const parseAttrString = (line: string): UMLAttribute => {
        const [n, ...rest] = line.split(':');
        return { name: (n || '').trim(), type: (rest.join(':') || '').trim() };
    };

    const buildModelFromCurrent = (): DiagramModel => {
        // Deriva modelo desde el estado actual (classes + relations)
        const classesNodes: UMLClassNode[] = classes.map(c => {
            let size: { width: number; height: number } | undefined = undefined;
            try {
                if (c.element && (c.element as any).size) {
                    const s = (c.element as any).size();
                    size = { width: s.width, height: s.height };
                }
            } catch { }
            return {
                id: `c-${c.displayId}`,
                displayId: c.displayId,
                name: c.name,
                position: { x: c.x, y: c.y },
                size,
                attributes: c.attributes.map(parseAttrString),
                methods: c.methods.map(parseMethodString),
                ...(c.stereotype ? { stereotype: c.stereotype } : {}),
                ...(c.abstract !== undefined ? { abstract: c.abstract } : {})
            };
        });
        return {
            version: 1,
            nextDisplayId: nextNumber,
            classes: classesNodes,
            relations
        };
    };

    // Normaliza displayId únicos en modelos importados o remotos y mantiene relaciones coherentes
    const normalizeModelDisplayIds = (model: DiagramModel): DiagramModel => {
        try {
            const classes = Array.isArray(model.classes) ? [...model.classes] : [];
            const relations = Array.isArray(model.relations) ? [...model.relations] : [];
            const used = new Set<number>();
            let maxId = 0;
            // Ocorrencias por id
            const occ: Record<number, number[]> = {};
            classes.forEach((c, idx) => {
                const idNum = Number(c.displayId);
                if (!occ[idNum]) occ[idNum] = [];
                occ[idNum].push(idx);
            });
            // Inicializar usados con el primer índice de cada id válido > 0
            for (const idStr of Object.keys(occ)) {
                const idNum = Number(idStr);
                if (Number.isFinite(idNum) && idNum > 0) {
                    // Mantener el primero
                    used.add(idNum);
                    if (idNum > maxId) maxId = idNum;
                }
            }
            let nextId = Math.max(1, maxId + 1);
            const invalidMapping = new Map<number, number>();
            // Reasignar: todos los inválidos y los duplicados a partir del segundo
            for (const [idStr, idxs] of Object.entries(occ)) {
                const idNum = Number(idStr);
                const isValid = Number.isFinite(idNum) && idNum > 0;
                if (!isValid) {
                    // Todos estos deben reasignarse
                    for (const idx of idxs) {
                        while (used.has(nextId)) nextId++;
                        const newId = nextId++;
                        used.add(newId);
                        invalidMapping.set(idNum, newId);
                        (classes[idx] as any).displayId = newId;
                        (classes[idx] as any).id = `c-${newId}`;
                    }
                    continue;
                }
                // Duplicados válidos: conservar el primero, reasignar el resto
                const [keep, ...dups] = idxs;
                if (typeof keep === 'number') {
                    (classes[keep] as any).displayId = idNum;
                    (classes[keep] as any).id = `c-${idNum}`;
                }
                for (const idx of dups) {
                    while (used.has(nextId)) nextId++;
                    const newId = nextId++;
                    used.add(newId);
                    (classes[idx] as any).displayId = newId;
                    (classes[idx] as any).id = `c-${newId}`;
                    // Importante: no mapear el id viejo a nuevo para no redirigir relaciones ambiguas
                }
            }
            // Actualizar relaciones solo para ids inválidos (no para duplicados)
            const classIds = new Set(classes.map(c => c.displayId));
            const names = new Map(classes.map(c => [c.displayId, c.name]));
            const normalizedRelations: UMLRelation[] = relations
                .map(r => {
                    let from = r.fromDisplayId;
                    let to = r.toDisplayId;
                    if (invalidMapping.has(from)) from = invalidMapping.get(from)!;
                    if (invalidMapping.has(to)) to = invalidMapping.get(to)!;
                    return withAssociationClass({ ...r, fromDisplayId: from, toDisplayId: to }, names.get(from) ?? '', names.get(to) ?? '');
                })
                .filter(r => classIds.has(r.fromDisplayId) && classIds.has(r.toDisplayId));

            // Recalcular nextDisplayId
            const newMax = Math.max(0, ...classes.map(c => c.displayId));
            const newNext = Math.max(model.nextDisplayId || 1, newMax + 1);

            return {
                version: 1,
                nextDisplayId: newNext,
                classes,
                relations: normalizedRelations
            } as DiagramModel;
        } catch {
            return model;
        }
    };

    const renderFromModel = (model: DiagramModel, g: joint.dia.Graph, includeButtons: boolean = true) => {
        console.log('renderFromModel called with:', model, 'includeButtons:', includeButtons);
        // Asegurar IDs únicos antes de renderizar
        const normalized = normalizeModelDisplayIds(model);

        // Limpia y pinta todo basado en modelo
        console.log('Freezing paper and clearing graph...');
        try {
            if (paper) {
                paper.freeze();
            }
        } catch { }

        try {
            g.clear();
            console.log('Graph cleared successfully');
        } catch (err) {
            console.error('Error clearing graph:', err);
        }

        const newClasses: ClassType[] = [];

        // Pintar clases
        const classList = [...(normalized.classes || [])].sort((a, b) => a.displayId - b.displayId);
        console.log('Rendering classes:', classList.length);

        for (const node of classList) {
            console.log('Rendering class:', node.name, 'at position:', node.position);

            const labelText = toLabelText(node.name, node.attributes);
            const fontSize = 12;
            let width = 220;
            let height = 140;

            if (node.size && typeof node.size.width === 'number' && typeof node.size.height === 'number') {
                width = node.size.width;
                height = node.size.height;
            } else {
                const paddingX = 20;
                const paddingY = 30;
                const lines = labelText.split('\n');
                let maxLineWidth = 0;
                lines.forEach(line => {
                    const { width } = measureText(line, fontSize);
                    if (width > maxLineWidth) maxLineWidth = width;
                });
                width = Math.max(220, maxLineWidth + paddingX);
                height = fontSize * lines.length + paddingY;
            }

            const rect = new joint.shapes.standard.Rectangle();

            // Set position first, then resize
            rect.position(node.position.x, node.position.y);
            rect.resize(width, height);

            console.log(`Element ${node.name} positioned at (${node.position.x}, ${node.position.y}) with size ${width}x${height}`);

            rect.attr(buildClassAttrs(node.name, node.displayId, node.attributes.map(a => `${a.name}: ${a.type}`), width));
            rect.markup = buildClassMarkup(width, includeButtons);

            // Add to graph and verify
            try {
                rect.addTo(g);
                console.log(`Element ${node.name} added to graph successfully`);

                // Verify position after adding
                const actualPos = rect.position();
                console.log(`Element ${node.name} actual position after addTo:`, actualPos);

            } catch (err) {
                console.error(`Error adding element ${node.name} to graph:`, err);
            }

            clampElementInside(rect);

            newClasses.push({
                id: Date.now() + Math.floor(Math.random() * 1000),
                name: node.name,
                x: node.position.x,
                y: node.position.y,
                displayId: node.displayId,
                attributes: node.attributes.map(a => `${a.name}: ${a.type}`),
                methods: (node.methods ?? []).map(m => `${m.name}(): ${m.returns ?? m.returnType ?? ''}`),
                stereotype: (node as any).stereotype,
                abstract: (node as any).abstract,
                element: rect
            });
        }

        console.log('Setting state with', newClasses.length, 'classes and', (model.relations || []).length, 'relations');

        // Update state but don't trigger autosave (we're applying remote changes)
        setClasses(newClasses);
        setRelations(normalized.relations || []);
        setNextNumber(normalized.nextDisplayId || (Math.max(0, ...newClasses.map(c => c.displayId)) + 1));

        // Pintar relaciones
        console.log('Rendering relations:', normalized.relations?.length || 0);
        const getElByDisplay = (idNum: number) => newClasses.find(c => c.displayId === idNum)?.element;

        for (const rel of normalized.relations || []) {
            const origenEl = getElByDisplay(rel.fromDisplayId);
            const destinoEl = getElByDisplay(rel.toDisplayId);
            if (!origenEl || !destinoEl) {
                console.warn('Could not find elements for relation:', rel);
                continue;
            }
            console.log('Creating relation from', rel.fromDisplayId, 'to', rel.toDisplayId);

            drawRelation(rel, g, origenEl, destinoEl, includeButtons);
        }

        console.log('renderFromModel completed. Total elements in graph:', g.getElements().length);
        console.log('Graph elements positions:');
        g.getElements().forEach(el => {
            const pos = el.position();
            const id = el.attr('idBadge/text');
            console.log(`Element ${id}: position (${pos.x}, ${pos.y})`);
        });

        // Don't unfreeze here - let the calling function handle it
        console.log('renderFromModel finished (paper still frozen)');
    };

    // Helper: add a single class node to the graph/state
    const addClassNode = (node: UMLClassNode, g: joint.dia.Graph, includeButtons: boolean = true): ClassType => {
        const labelText = toLabelText(node.name, node.attributes);
        const fontSize = 12;
        let width = 220;
        let height = 140;
        if (node.size && typeof node.size.width === 'number' && typeof node.size.height === 'number') {
            width = node.size.width; height = node.size.height;
        } else {
            const paddingX = 20; const paddingY = 30;
            const lines = labelText.split('\n');
            let maxLineWidth = 0; lines.forEach(line => { const m = measureText(line, fontSize); if (m.width > maxLineWidth) maxLineWidth = m.width; });
            width = Math.max(220, maxLineWidth + paddingX); height = fontSize * lines.length + paddingY;
        }
        const rect = new joint.shapes.standard.Rectangle();
        rect.position(node.position.x, node.position.y);
        rect.resize(width, height);
        rect.attr(buildClassAttrs(node.name, node.displayId, [...node.attributes.map(a => `${a.name}: ${a.type}`), ...(node.methods ?? []).map(m => `${m.name}(): ${m.returns ?? m.returnType ?? ''}`)], width));
        rect.markup = buildClassMarkup(width, includeButtons);
        rect.addTo(g);
        clampElementInside(rect);
        return {
            id: Date.now() + Math.floor(Math.random() * 1000),
            name: node.name,
            x: node.position.x,
            y: node.position.y,
            displayId: node.displayId,
            attributes: node.attributes.map(a => `${a.name}: ${a.type}`),
            methods: (node.methods ?? []).map(m => `${m.name}(): ${m.returns ?? m.returnType ?? ''}`),
            stereotype: (node as any).stereotype,
            abstract: (node as any).abstract,
            element: rect
        };
    };

    // Helper: add a single relation to the graph/state
    const addRelationLink = (rel: UMLRelation, g: joint.dia.Graph) => {
        const origenEl = classesRef.current.find(c => c.displayId === rel.fromDisplayId)?.element;
        const destinoEl = classesRef.current.find(c => c.displayId === rel.toDisplayId)?.element;
        if (!origenEl || !destinoEl) return false;
        if (g.getCell(rel.id)) return true;
        const complete = withAssociationClass(rel, classesRef.current.find(c => c.element === origenEl)!.name, classesRef.current.find(c => c.element === destinoEl)!.name);
        drawRelation(complete, g, origenEl, destinoEl, roleRef.current !== 'vista');
        setRelations(prev => prev.some(item => item.id === rel.id) ? prev : [...prev, complete]);
        return true;
    };

    // Asegura que los elementos no salgan del área visible del diagrama
    const clampElementInside = (element: joint.dia.Element) => {
        const canvas = diagramaRef.current;
        if (!canvas) return;
        const cw = canvas.clientWidth || 0;
        const ch = canvas.clientHeight || 0;
        const s = scale || 1;
        const size = (element as any).size ? (element as any).size() : { width: 0, height: 0 };
        const pos = (element as any).position ? (element as any).position() : { x: 0, y: 0 };
        const maxXGraph = Math.max(0, cw / s - size.width);
        const maxYGraph = Math.max(0, ch / s - size.height);
        const nx = Math.min(Math.max(0, pos.x), maxXGraph);
        const ny = Math.min(Math.max(0, pos.y), maxYGraph);
        if (nx !== pos.x || ny !== pos.y) {
            (element as any).position(nx, ny);
        }
    };

    // Clamp durante el arrastre
    useEffect(() => {
        if (!graph) return;
        const onChangePos = (cell: any) => {
            if (cell && typeof cell.isElement === 'function' && cell.isElement()) {
                clampElementInside(cell as joint.dia.Element);
                // sincroniza posición en estado
                setClasses(prev => prev.map(c => c.element === cell ? { ...c, x: (cell as any).position().x, y: (cell as any).position().y } : c));

                // emitir movimiento con debounce
                try {
                    if (applyingRemoteRef.current) return;
                    if (moveDebounceRef.current) window.clearTimeout(moveDebounceRef.current);
                    const el = cell as any;
                    const pos = el.position ? el.position() : { x: 0, y: 0 };
                    moveDebounceRef.current = window.setTimeout(() => {
                        const pid = projectId ? Number(projectId) : undefined;
                        if (pid) {
                            // minimal payload for moved class
                            let displayId: number | undefined = undefined;
                            try {
                                const cls = classesRef.current.find(c => c.element === cell);
                                if (cls) displayId = cls.displayId;
                                if (displayId === undefined && el?.attr) {
                                    const badge = el.attr('idBadge/text');
                                    if (badge) displayId = Number(badge);
                                }
                            } catch { }
                            const payload: DiagramUpdate = {
                                projectId: pid,
                                userId: Number(localStorage.getItem('userId') || 0),
                                diagramData: displayId !== undefined ? { displayId, x: pos.x, y: pos.y } : { classes: classesRef.current.map(c => ({ displayId: c.displayId, x: c.x, y: c.y })) },
                                changeType: 'move',
                                elementId: displayId,
                                timestamp: new Date().toISOString()
                            };
                            // cursor move event
                            try { socketService.sendCursorMove({ projectId: pid, userId: Number(localStorage.getItem('userId') || 0), x: pos.x, y: pos.y, userName: localStorage.getItem('userName') || '' }); } catch { }
                            try { socketService.sendDiagramUpdate(payload); } catch { }
                            // programar guardado del modelo completo
                            scheduleAutoSave();
                        }
                    }, 120);
                } catch (err) { }
            }
        };
        (graph as any).on('change:position', onChangePos);
        // Observadores de cambios en relaciones (links)
        const onAdd = (cell: any) => {
            try {
                if (applyingRemoteRef.current) return;
                if (creatingLinkRef.current) return; // evitar doble emisión al crear desde código
                if (cell && typeof cell.isLink === 'function' && cell.isLink()) {
                    scheduleAutoSave();
                    const pid = projectId ? Number(projectId) : undefined;
                    if (pid) {
                        const sourceId = (cell.get('source')?.id) as string | undefined;
                        const targetId = (cell.get('target')?.id) as string | undefined;
                        const fromCls = classesRef.current.find(c => (c.element as any)?.id === sourceId);
                        const toCls = classesRef.current.find(c => (c.element as any)?.id === targetId);
                        if (fromCls && toCls) {
                            const minimalRel: UMLRelation = { id: `r-${Date.now()}`, fromDisplayId: fromCls.displayId, toDisplayId: toCls.displayId, type: 'asociacion' };
                            const payload: DiagramUpdate = { projectId: pid, userId: Number(localStorage.getItem('userId') || 0), diagramData: { relation: minimalRel }, changeType: 'create_relation', elementId: undefined, timestamp: new Date().toISOString() };
                            try { socketService.sendDiagramUpdate(payload); } catch { }
                        }
                    }
                }
            } catch { }
        };
        const onRemove = (cell: any) => {
            try {
                if (applyingRemoteRef.current) return;
                if (cell && typeof cell.isLink === 'function' && cell.isLink()) {
                    if (suppressLinkEmitRef.current) return; // no emitir cuando estamos borrando por cascada
                    const pid = projectId ? Number(projectId) : undefined;
                    if (pid) {
                        try {
                            const sourceId = (cell.get('source')?.id) as string | undefined;
                            const targetId = (cell.get('target')?.id) as string | undefined;
                            const fromCls = classesRef.current.find(c => (c.element as any)?.id === sourceId);
                            const toCls = classesRef.current.find(c => (c.element as any)?.id === targetId);
                            if (fromCls && toCls) {
                                // actualiza estado local sin re-render total
                                setRelations(prev => prev.filter(r => r.id !== String(cell.id)));
                                scheduleAutoSave();
                                const payload: DiagramUpdate = {
                                    projectId: pid,
                                    userId: Number(localStorage.getItem('userId') || 0),
                                    diagramData: { relationId: String(cell.id), fromDisplayId: fromCls.displayId, toDisplayId: toCls.displayId },
                                    changeType: 'delete_relation',
                                    elementId: undefined,
                                    timestamp: new Date().toISOString()
                                };
                                try { socketService.sendDiagramUpdate(payload); } catch { }
                            } else {
                                // fallback a autosave si no se puede mapear
                                scheduleAutoSave();
                            }
                        } catch {
                            scheduleAutoSave();
                        }
                    }
                }
                if (cell && typeof cell.isElement === 'function' && cell.isElement()) {
                    // A class was removed via keyboard/delete, broadcast minimal delete
                    const pid = projectId ? Number(projectId) : undefined;
                    if (pid) {
                        const cls = classesRef.current.find(c => c.element === cell);
                        const displayId = cls?.displayId;
                        if (displayId != null) {
                            setClasses(prev => prev.filter(c => c.displayId !== displayId));
                            setRelations(prev => prev.filter(r => r.fromDisplayId !== displayId && r.toDisplayId !== displayId));
                            scheduleAutoSave();
                            const payload: DiagramUpdate = { projectId: pid, userId: Number(localStorage.getItem('userId') || 0), diagramData: { displayId }, changeType: 'delete_element', elementId: displayId, timestamp: new Date().toISOString() };
                            try { socketService.sendDiagramUpdate(payload); } catch { }
                        }
                    }
                }
            } catch { }
        };
        const onLinkChange = (cell: any, _value: unknown, options?: {layoutOnly?: boolean}) => {
            if (options?.layoutOnly) return;
            try {
                if (applyingRemoteRef.current) return;
                if (cell && typeof cell.isLink === 'function' && cell.isLink()) {
                    scheduleAutoSave();
                    const pid = projectId ? Number(projectId) : undefined;
                    if (pid) {
                        const payload: DiagramUpdate = { projectId: pid, userId: Number(localStorage.getItem('userId') || 0), diagramData: buildModelFromCurrent(), changeType: 'edit_relation', elementId: undefined, timestamp: new Date().toISOString() };
                        try { socketService.sendDiagramUpdate(payload); } catch { }
                    }
                }
            } catch { }
        };
        (graph as any).on('add', onAdd);
        (graph as any).on('remove', onRemove);
        (graph as any).on('change:source', onLinkChange);
        (graph as any).on('change:target', onLinkChange);
        (graph as any).on('change:vertices', onLinkChange);

        return () => {
            (graph as any).off('change:position', onChangePos as any);
            (graph as any).off('add', onAdd as any);
            (graph as any).off('remove', onRemove as any);
            (graph as any).off('change:source', onLinkChange as any);
            (graph as any).off('change:target', onLinkChange as any);
            (graph as any).off('change:vertices', onLinkChange as any);
        };
    }, [graph, scale]);

    // Clamp cuando se redimensiona la ventana
    useEffect(() => {
        const onResize = () => {
            classes.forEach(c => c.element && clampElementInside(c.element));
        };
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, [classes, scale]);

    // Escuchar acciones de IA emitidas desde AudioIAPage
    useEffect(() => {
        function onAIAction(e: Event) {
            const ce = e as CustomEvent<ActionSuggestion>;
            const action = ce.detail;
            if (!action) return;
            // Proteger: solo creador/editor pueden ejecutar acciones IA que modifican el diagrama
            if (!(myRole === 'creador' || myRole === 'editor')) return;
            // Aplicar cualquier acción contra el modelo estructurado y re-renderizar completo
            const gInst = graphRef.current;
            const pInst = paperRef.current;
            if (!gInst || !pInst) return;
            try {
                applyingRemoteRef.current = true;
                try { pInst.freeze(); } catch { }

                const current = buildModelFromCurrent();
                const updated = applyActionToDiagram(action, current);

                // Render con botones según rol
                const showButtons = roleRef.current === 'creador' || roleRef.current === 'editor';
                renderFromModel(updated, gInst, showButtons);

                // Broadcast modelo completo para sincronizar a colaboradores
                const pidNum = projectId ? Number(projectId) : Number(getActiveProjectId() || 0);
                if (pidNum) {
                    try { if (socketService.isConnected() && !socketService.isInProject(pidNum)) socketService.joinProject(pidNum); } catch { }
                    const payload: DiagramUpdate = {
                        projectId: pidNum,
                        userId: Number(localStorage.getItem('userId') || 0),
                        diagramData: updated,
                        changeType: 'import',
                        elementId: undefined,
                        timestamp: new Date().toISOString()
                    };
                    try { socketService.sendDiagramUpdate(payload); } catch { }
                    const selfId = Number(localStorage.getItem('userId') || 0);
                    const selfName = getUserDisplay(selfId);
                    addActivity(String(pidNum), { type: 'change', message: `${selfName} aplicó acción IA: ${action.type}`, byUserId: selfId, byName: selfName });
                    setActivities(getActivities(String(pidNum)));
                    scheduleAutoSave();
                }
            } catch (err) {
                console.error('Error aplicando acción de IA:', err);
            } finally {
                setTimeout(() => {
                    try {
                        pInst.unfreeze();
                        // force views update
                        gInst.getElements().forEach(el => { const v = pInst.findViewByModel(el); v?.update(); });
                    } catch { }
                    applyingRemoteRef.current = false;
                }, 80);
            }
        }
        window.addEventListener('diagram-ai-action', onAIAction as EventListener);
        return () => window.removeEventListener('diagram-ai-action', onAIAction as EventListener);
    }, [graph, classes, nextNumber, relationType, originCard, destCard, relationVerb, myRole]);

    const nuevaClase = () => {
        if (!graph || !(myRole === 'creador' || myRole === 'editor')) return;
        const id = Date.now();
        const name = 'Nuevo';
        const x = 100 + classes.length * 50;
        const y = 100 + classes.length * 50;
        const displayId = nextNumber;
        const attributes: string[] = ['atributo1: String', 'atributo2: Int'];
        const methods: string[] = [];

        const labelText = `${name}\n-----------------------\n${attributes.join('\n')}`;
        const fontSize = 12;
        const lines = labelText.split('\n');
        let maxLineWidth = 0;
        lines.forEach(line => {
            const { width } = measureText(line, fontSize);
            if (width > maxLineWidth) maxLineWidth = width;
        });
        const width = Math.max(CLASS_MIN_WIDTH, maxLineWidth + 40);
        const height = classNodeHeight(attributes.length + methods.length);

        const rect = new joint.shapes.standard.Rectangle();
        rect.position(x, y);
        rect.resize(width, height);
        rect.attr(buildClassAttrs(name, displayId, [...attributes, ...methods], width));
        rect.markup = buildClassMarkup(width, true);

        rect.addTo(graph);
        clampElementInside(rect);

        setClasses([...classes, { id, name, x, y, displayId, attributes, methods, element: rect }]);
        setNextNumber(n => n + 1);
        const pidNum = projectId ? Number(projectId) : Number(getActiveProjectId() || 0);
        if (pidNum) {
            const selfId = Number(localStorage.getItem('userId') || 0);
            const selfName = getUserDisplay(selfId);
            addActivity(String(pidNum), { type: 'create_class', message: `${selfName} creó clase #${displayId} (${name})`, byUserId: selfId, byName: selfName });
            setActivities(getActivities(String(pidNum)));
            try {
                const newNode: UMLClassNode = { id: `c-${displayId}`, displayId, name, position: { x, y }, size: { width, height }, attributes: attributes.map((line: string) => parseAttrString(line)), methods: [] };
                const payload: DiagramUpdate = { projectId: pidNum, userId: Number(localStorage.getItem('userId') || 0), diagramData: { node: newNode }, changeType: 'create_class', elementId: displayId, timestamp: new Date().toISOString() };
                try { if (socketService.isConnected() && !socketService.isInProject(pidNum)) socketService.joinProject(pidNum); } catch { }
                socketService.sendDiagramUpdate(payload);
                scheduleAutoSave();
            } catch { }
        }
    };

    // Crear relación azul visible entre clases seleccionadas por ID
    const crearRelacion = () => {
        if (!graph || !originNum || !destNum || !(myRole === 'creador' || myRole === 'editor')) return;
        const origen = classes.find(cls => cls.displayId === Number(originNum));
        const destino = classes.find(cls => cls.displayId === Number(destNum));
        if (!origen?.element || !destino?.element) return;

        const relationPayload: UMLRelation = {
            id: crypto.randomUUID(), fromDisplayId: origen.displayId, toDisplayId: destino.displayId,
            type: relationType as UMLRelationType,
            ...(relationType === 'asociacion' ? {
                originCard,
                destCard,
                verb: relationVerb.trim()
            } : {})
        };
        creatingLinkRef.current = true;
        try { addRelationLink(relationPayload, graph); }
        finally { creatingLinkRef.current = false; }
        setOriginNum('');
        setDestNum('');
        const pidNumRel = projectId ? Number(projectId) : Number(getActiveProjectId() || 0);
        if (pidNumRel) {
            const selfId = Number(localStorage.getItem('userId') || 0);
            const selfName = getUserDisplay(selfId);
            addActivity(String(pidNumRel), { type: 'create_relation', message: `${selfName} creó relación ${relationType} entre #${originNum} y #${destNum}${relationType === 'asociacion' && relationVerb ? ` (${relationVerb})` : ''}`, byUserId: selfId, byName: selfName });
            setActivities(getActivities(String(pidNumRel)));
            try {
                const payload: DiagramUpdate = { projectId: pidNumRel, userId: Number(localStorage.getItem('userId') || 0), diagramData: { relation: relationPayload }, changeType: 'create_relation', elementId: undefined, timestamp: new Date().toISOString() };
                try { if (socketService.isConnected() && !socketService.isInProject(pidNumRel)) socketService.joinProject(pidNumRel); } catch { }
                socketService.sendDiagramUpdate(payload);
                scheduleAutoSave();
            } catch { }
        }
    };

    const downloadDiagramAsJSON = (_graph: joint.dia.Graph | null) => {
        const model = buildModelFromCurrent();
        const json = JSON.stringify(model, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        saveAs(blob, 'diagram.json');
    };

    const uploadDiagramFromJSON = (event: React.ChangeEvent<HTMLInputElement>, graph: joint.dia.Graph | null) => {
        if (!graph || !event.target.files || event.target.files.length === 0) return;
        const file = event.target.files[0];
        const reader = new FileReader();
        reader.onload = (e) => {
            if (e.target?.result) {
                const json = JSON.parse(e.target.result as string);
                if (json && Array.isArray(json.classes)) {
                    // Es nuestro modelo estructurado
                    applyingRemoteRef.current = true;
                    try { renderFromModel(json as DiagramModel, graph); }
                    finally { paper?.unfreeze(); applyingRemoteRef.current = false; }
                    // Broadcast import to collaborators
                    const pidNum = projectId ? Number(projectId) : Number(getActiveProjectId() || 0);
                    if (pidNum) {
                        try { if (socketService.isConnected() && !socketService.isInProject(pidNum)) socketService.joinProject(pidNum); } catch { }
                        const payload: DiagramUpdate = {
                            projectId: pidNum,
                            userId: Number(localStorage.getItem('userId') || 0),
                            diagramData: json,
                            changeType: 'import',
                            elementId: undefined,
                            timestamp: new Date().toISOString()
                        };
                        socketService.sendDiagramUpdate(payload);
                        const selfId = Number(localStorage.getItem('userId') || 0);
                        const selfName = getUserDisplay(selfId);
                        addActivity(String(pidNum), { type: 'note', message: `${selfName} importó un diagrama desde JSON`, byUserId: selfId, byName: selfName });
                        setActivities(getActivities(String(pidNum)));
                        scheduleAutoSave();
                    }
                } else {
                    // Intento de compatibilidad con JSON de JointJS
                    const normalized = normalizeDiagramJSON(json);
                    try { (paper as any)?.freeze?.(); } catch { }
                    graph.fromJSON(normalized);
                    try { (paper as any)?.unfreeze?.(); } catch { }
                    rebuildStateFromGraph(graph);
                    // Broadcast as structured model after rebuilding
                    const pidNum = projectId ? Number(projectId) : Number(getActiveProjectId() || 0);
                    if (pidNum) {
                        try { if (socketService.isConnected() && !socketService.isInProject(pidNum)) socketService.joinProject(pidNum); } catch { }
                        const model = buildModelFromCurrent();
                        const payload: DiagramUpdate = {
                            projectId: pidNum,
                            userId: Number(localStorage.getItem('userId') || 0),
                            diagramData: model,
                            changeType: 'import',
                            elementId: undefined,
                            timestamp: new Date().toISOString()
                        };
                        socketService.sendDiagramUpdate(payload);
                        const selfId = Number(localStorage.getItem('userId') || 0);
                        const selfName = getUserDisplay(selfId);
                        addActivity(String(pidNum), { type: 'note', message: `${selfName} importó un diagrama desde JSON`, byUserId: selfId, byName: selfName });
                        setActivities(getActivities(String(pidNum)));
                        scheduleAutoSave();
                    }
                }
            }
            // Permitir volver a importar el mismo archivo si es necesario
            try { if (event?.target) (event.target as HTMLInputElement).value = ''; } catch { }
        };
        reader.readAsText(file);
    };

    const saveProject = async (graph: joint.dia.Graph | null) => {
        if (!graph) return;
        const diagramaObj = buildModelFromCurrent();
        try {
            if (projectId) {
                cancelAutoSave();
                const graphAtSave = graphRef.current;
                await persistProjectDiagram(Number(projectId), diagramaObj);
                if (graphRef.current !== graphAtSave) return;
                setSavedRevision(current => current + 1);
                notify('Diagrama guardado en el proyecto.', 'success');
            } else {
                // fallback: crear proyecto nuevo
                const response = await projectApi.createProject({
                    name: 'Nuevo Proyecto',
                    description: 'Proyecto creado desde el lienzo',
                    diagrama_json: diagramaObj,
                    is_public: true,
                });
                console.log('Proyecto creado:', response);
                notify('Proyecto creado correctamente.', 'success');
            }
        } catch (error) {
            console.error('Error al guardar el proyecto:', error);
            notify('No se pudo guardar el proyecto. Revisa la consola para más detalles.', 'error');
        }
    };

    // Ensure active project id is set (so collaboration utilities and invitation API send correct project id)
    useEffect(() => {
        if (projectId) {
            setActiveProjectId(projectId);
        }
    }, [projectId]);

    // Cargar diagrama del backend cuando haya graph y projectId (también capturamos creatorId)
    useEffect(() => {
        let active = true;
        const load = async () => {
            if (!graph || !paper || !projectId || loadedFromServerRef.current) return;
            try {
                const proj = await projectApi.getProjectById(Number(projectId));
                if (!active) return;
                // OJO: el backend devuelve rol del usuario actual y colaboradores embebidos
                const roleLower = (proj?.rol || '').toLowerCase();
                setMyRole(roleLower as any);
                setIsOwner(roleLower === 'creador');
                setProjectTitle((proj as any)?.name || `Proyecto #${projectId}`);
                // creatorId no usado directamente por UI
                // Mapear colaboradores si vienen en la respuesta
                const mappedColabs: ServerCollab[] = (proj as any)?.colaboradores ? (proj as any).colaboradores.map((col: any) => {
                    const u = col.usuario || {};
                    const name = u.name ?? u.nombre ?? '';
                    const email = u.email ?? u.correo ?? '';
                    const rolStr = String(col.rol || '').toLowerCase();
                    const isCreator = rolStr.includes('creador');
                    let role: 'editor' | 'vista' = rolStr.includes('editor') ? 'editor' : 'vista';
                    return { userId: u.id, name, email, role, isCreator };
                }) : [];
                setServerCollabs(mappedColabs);
                let data = proj?.diagrama_json;
                if (data) {
                    const showButtons = roleLower === 'creador' || roleLower === 'editor';
                    // Si viene como string, intentar parsear
                    try {
                        if (typeof data === 'string') {
                            data = JSON.parse(data);
                        }
                    } catch { }
                    if (data && typeof data === 'object' && Array.isArray((data as any).classes)) {
                        // Cargar desde modelo estructurado
                        console.log('Loading structured model from server...');
                        renderFromModel(data as DiagramModel, graph, showButtons);

                        // Unfreeze and force update for initial load
                        setTimeout(() => {
                            try {
                                console.log('Unfreezing paper after initial load...');
                                if (paper) {
                                    paper.unfreeze();

                                    // Force redraw all elements
                                    const elements = graph.getElements();
                                    console.log('Initial load: forcing update of', elements.length, 'elements');
                                    elements.forEach(element => {
                                        const view = paper.findViewByModel(element);
                                        if (view) {
                                            view.update();
                                        }
                                    });

                                    // Force a complete redraw
                                    try {
                                        (paper as any).dumpViews();
                                        (paper as any).renderViews();
                                    } catch { }
                                }
                            } catch (err) {
                                console.error('Error during initial paper update:', err);
                            }
                        }, 100);

                    } else if (data && typeof data === 'object') {
                        // Compatibilidad: JSON de JointJS anterior
                        console.log('Loading legacy JointJS format from server...');
                        const normalized = normalizeDiagramJSON(data);
                        try {
                            if (paper) {
                                paper.freeze();
                            }
                        } catch { }
                        try { (graph as any).fromJSON?.(normalized); } catch (e) { console.warn('fromJSON falló, JSON no es de JointJS', e); }
                        try {
                            const elements = (graph as any).getElements ? (graph as any).getElements() : [];
                            elements.forEach((el: any) => ensureClassMarkup(el, showButtons));
                        } catch { }
                        rebuildStateFromGraph(graph);

                        // Unfreeze after processing
                        setTimeout(() => {
                            try {
                                if (paper) {
                                    paper.unfreeze();
                                    console.log('Paper unfrozen after legacy format load');
                                }
                            } catch { }
                        }, 100);
                    } else {
                        // Formato desconocido: limpiar
                        setClasses([]);
                        setRelations([]);
                        setNextNumber(1);
                    }
                } else {
                    // limpiar estado por si acaso
                    setClasses([]);
                    setRelations([]);
                    setNextNumber(1);
                }
                loadedFromServerRef.current = true;
            } catch (err: any) {
                if (!active) return;
                console.error('Error cargando proyecto:', err);
                const status = err?.response?.status;
                if (status === 403) {
                    notify('No tienes acceso a este proyecto.', 'error');
                } else if (status === 404) {
                    notify('Proyecto no encontrado.', 'error');
                } else {
                    notify('No se pudo cargar el proyecto.', 'error');
                }
            }
        };
        void load();
        return () => { active = false; };
    }, [graph, projectId, paper]);

    // Cargar colaboradores del servidor
    const loadServerCollaborators = async () => {
        if (!projectId) return;
        try {
            const proj = await projectApi.getProjectById(Number(projectId));
            const roleLower = (proj?.rol || '').toLowerCase();
            setMyRole(roleLower as any);
            setIsOwner(roleLower === 'creador');
            if ((proj as any)?.name) setProjectTitle((proj as any).name);
            const mapped: ServerCollab[] = (proj as any)?.colaboradores ? (proj as any).colaboradores.map((col: any) => {
                const u = col.usuario || {};
                const name = u.name ?? u.nombre ?? '';
                const email = u.email ?? u.correo ?? '';
                const rolStr = String(col.rol || '').toLowerCase();
                const isCreator = rolStr.includes('creador');
                let role: 'editor' | 'vista' = rolStr.includes('editor') ? 'editor' : 'vista';
                return { userId: u.id, name, email, role, isCreator };
            }) : [];
            setServerCollabs(mapped);
        } catch (err) {
            console.error('No se pudieron cargar colaboradores del proyecto:', err);
        }
    };

    // Cargar colaboradores al abrir el panel o al cambiar projectId
    useEffect(() => {
        if (dock === 'collab') loadServerCollaborators();
    }, [dock, projectId]);

    const editableAssociation = ['creador','editor'].includes(myRole) && relations.find(r => r.id === editingRelation && r.type === 'asociacion');
    const roleLabel = myRole === 'creador' ? 'Creador' : myRole === 'editor' ? 'Editor' : myRole === 'vista' ? 'Solo lectura' : 'Cargando…';
    const relationOptions: { value: UMLRelationType; label: string }[] = [
        { value: 'asociacion', label: 'Asociación' },
        { value: 'herencia', label: 'Herencia' },
        { value: 'agregacion', label: 'Agregación' },
        { value: 'composicion', label: 'Composición' }
    ];
    const canEdit = myRole === 'creador' || myRole === 'editor';
    const canViewValidation = ['creador', 'editor', 'vista'].includes(myRole) && !!paper;
    const editingClass = editModal.element ? classes.find(c => c.element === editModal.element) : undefined;
    const zoomBy = (delta: number) => {
        if (!paper) return;
        const next = Math.max(0.3, Math.min(2, Math.round((scale + delta) * 10) / 10));
        paper.scale(next, next);
        setScale(next);
    };
    const fitDiagramToView = () => {
        if (!paper || !graph) return;
        const elements = graph.getElements();
        if (!elements.length) {
            paper.scale(1, 1);
            paper.translate(0, 0);
            setScale(1);
            return;
        }
        const bbox = graph.getBBox();
        if (!bbox || !bbox.width || !bbox.height) return;
        const size = paper.getComputedSize();
        // Reserva espacio para la barra superior, el zoom y el panel abierto.
        const topInset = 88;
        const bottomInset = 88;
        const leftInset = 32;
        const dock = document.querySelector('.side-dock, .validation-panel');
        const canvasEl = ((paper as any).el as HTMLElement | undefined)?.closest('.canvas') as HTMLElement | null;
        const rightInset = dock && canvasEl
            ? Math.max(96, canvasEl.getBoundingClientRect().right - dock.getBoundingClientRect().left + 20)
            : 96;
        const availableWidth = Math.max(120, size.width - leftInset - rightInset);
        const availableHeight = Math.max(120, size.height - topInset - bottomInset);
        const next = Math.max(0.3, Math.min(1.25, Math.min(
            availableWidth / bbox.width,
            availableHeight / bbox.height
        )));
        paper.scale(next, next);
        const offsetX = leftInset + Math.max(0, (availableWidth - bbox.width * next) / 2);
        const offsetY = topInset + Math.max(0, (availableHeight - bbox.height * next) / 2);
        paper.translate(offsetX - bbox.x * next, offsetY - bbox.y * next);
        setScale(next);
    };
    return (
        <div className={`diagrama-contenedor ${theme === 'dark' ? 'dia-dark' : ''}`} data-theme={theme}>
            {/* Barra lateral de herramientas */}
            {myRole !== 'vista' && !sidebarCollapsed && (
                <aside className="diagram-sidebar" aria-label="Herramientas del diagrama">
                    <div className="dsb-head">
                        <div className="dsb-brand">
                            <span className="dsb-logo"><Network size={19} /></span>
                            <div className="dsb-brand-text">
                                <span className="dsb-brand-title">DiagramaIA</span>
                                <span className="dsb-brand-sub">Editor UML</span>
                            </div>
                        </div>
                        <button type="button" className="dsb-collapse" onClick={() => setSidebarCollapsed(true)} title="Ocultar herramientas" aria-label="Ocultar herramientas">
                            <PanelLeftClose size={16} />
                        </button>
                    </div>

                    <div className="dsb-body">
                        <button type="button" className="dsb-primary" onClick={nuevaClase}>
                            <Plus size={16} /> Nueva clase
                        </button>

                        <section className="dsb-section" aria-label="Crear relación">
                            <h4 className="dsb-section-title"><Link2 size={13} /> Relación</h4>
                            <div className="dsb-types" role="group" aria-label="Tipo de relación">
                                {relationOptions.map(option => (
                                    <button
                                        key={option.value}
                                        type="button"
                                        className={`dsb-type${relationType === option.value ? ' active' : ''}`}
                                        onClick={() => setRelationType(option.value)}
                                        aria-pressed={relationType === option.value}
                                    >
                                        {option.label}
                                    </button>
                                ))}
                            </div>

                            {relationType === 'asociacion' && (
                                <>
                                    <div className="dsb-grid-2">
                                        <label className="dsb-field">
                                            <span>Card. origen</span>
                                            <input type="text" value={originCard} onChange={e => setOriginCard(e.target.value)} placeholder="1..*" />
                                        </label>
                                        <label className="dsb-field">
                                            <span>Card. destino</span>
                                            <input type="text" value={destCard} onChange={e => setDestCard(e.target.value)} placeholder="1..*" />
                                        </label>
                                    </div>
                                    <label className="dsb-field">
                                        <span>Verbo de la relación</span>
                                        <input type="text" value={relationVerb} onChange={e => setRelationVerb(e.target.value)} placeholder="p. ej. contiene" />
                                    </label>
                                </>
                            )}

                            <div className="dsb-grid-2">
                                <label className="dsb-field">
                                    <span>{relationType === 'herencia' ? 'Clase hija (N.º)' : relationType === 'asociacion' ? 'Origen (N.º)' : 'Clase parte (N.º)'}</span>
                                    <input
                                        type="number"
                                        value={originNum}
                                        onChange={e => setOriginNum(e.target.value)}
                                        placeholder="1"
                                    />
                                </label>
                                <label className="dsb-field">
                                    <span>{relationType === 'herencia' ? 'Clase padre (N.º)' : relationType === 'asociacion' ? 'Destino (N.º)' : 'Clase todo (N.º)'}</span>
                                    <input
                                        type="number"
                                        value={destNum}
                                        onChange={e => setDestNum(e.target.value)}
                                        placeholder="2"
                                    />
                                </label>
                            </div>

                            <button
                                type="button"
                                onClick={crearRelacion}
                                disabled={!originNum || !destNum || !canEdit}
                                className="dsb-action"
                                title={!originNum || !destNum ? 'Completa los números de las clases para dibujar' : 'Dibujar relación'}
                            >
                                <Link2 size={14} /> Dibujar relación
                            </button>
                        </section>

                        <section className="dsb-section" aria-label="Archivo y proyecto">
                            <h4 className="dsb-section-title"><FolderOpen size={13} /> Archivo</h4>
                            <div className="dsb-grid-2">
                                <button type="button" className="dsb-tool" onClick={() => downloadDiagramAsJSON(graph)} title="Exportar diagrama como JSON">
                                    <Download size={14} /><span>Exportar</span>
                                </button>
                                <label className="dsb-tool" title="Importar diagrama desde JSON">
                                    <Upload size={14} /><span>Importar</span>
                                    <input type="file" accept="application/json" onChange={e => uploadDiagramFromJSON(e, graph)} className="file-input-hidden" />
                                </label>
                                <button type="button" className="dsb-tool" onClick={() => setShowImportImageModal(true)} title="Importar un diagrama desde una imagen">
                                    <ImageIcon size={14} /><span>Imagen</span>
                                </button>
                                <button type="button" className="dsb-tool" onClick={() => saveProject(graph)} title="Guardar proyecto">
                                    <Save size={14} /><span>Guardar</span>
                                </button>
                            </div>
                        </section>

                        <section className="dsb-section" aria-label="Generar código">
                            <h4 className="dsb-section-title"><Sparkles size={13} /> Generar código</h4>
                            <button
                                type="button"
                                className="dsb-gen backend"
                                title="Generar Backend (Spring Boot)"
                                onClick={() => {
                                    if (projectId) navigate(`/generate/${projectId}`);
                                    else notify('Primero abre o guarda un proyecto para generar el backend.', 'error');
                                }}
                            >
                                <Server size={15} /> Backend Spring Boot
                            </button>
                            <button
                                type="button"
                                className="dsb-gen flutter"
                                title="Generar Frontend (Flutter)"
                                onClick={() => {
                                    if (projectId) navigate(`/generate-frontend/${projectId}`);
                                    else notify('Primero abre o guarda un proyecto para generar el frontend.', 'error');
                                }}
                            >
                                <Smartphone size={15} /> Frontend Flutter
                            </button>
                        </section>
                    </div>

                    <div className="dsb-foot">
                        <span className={`dsb-role ${myRole || 'vista'}`}>{roleLabel}</span>
                        <button type="button" className="dsb-back" onClick={() => navigate('/dashboard')}>
                            <ArrowLeft size={14} /> Volver a proyectos
                        </button>
                    </div>
                </aside>
            )}

            {/* Lienzo */}
            <div className="canvas">
                <div className="paper-host" ref={diagramaRef} style={{ width: '100%', height: '100%' }} />

                {/* Barra superior flotante */}
                <div className="diagram-topbar">
                    {myRole !== 'vista' && (
                        <button
                            type="button"
                            className="tb-icon"
                            onClick={() => setSidebarCollapsed(value => !value)}
                            title={sidebarCollapsed ? 'Mostrar herramientas' : 'Ocultar herramientas'}
                            aria-label={sidebarCollapsed ? 'Mostrar herramientas' : 'Ocultar herramientas'}
                        >
                            <PanelLeft size={17} />
                        </button>
                    )}
                    <div className="tb-project">
                        <span className="tb-project-name" title={projectTitle || undefined}>{projectTitle || `Proyecto #${projectId ?? ''}`}</span>
                        <span className={`tb-role ${myRole || 'vista'}`}>{roleLabel}</span>
                    </div>
                    <div className="tb-divider" />
                    {canEdit && (
                        <button type="button" className="tb-btn primary" onClick={nuevaClase} title="Crear una clase">
                            <Plus size={15} /><span>Clase</span>
                        </button>
                    )}
                    <div className="tb-spacer" />
                    <button
                        type="button"
                        className="tb-btn theme-toggle"
                        onClick={() => setTheme(current => current === 'light' ? 'dark' : 'light')}
                        title={theme === 'light' ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro'}
                        aria-label={theme === 'light' ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro'}
                    >
                        {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
                        <span>{theme === 'light' ? 'Oscuro' : 'Claro'}</span>
                    </button>
                    {canEdit && (
                        <button type="button" className="tb-btn" onClick={() => saveProject(graph)} disabled={!graph} title="Guardar el proyecto">
                            <Save size={15} /><span>Guardar</span>
                        </button>
                    )}
                </div>

                {editableAssociation && <AssociationEditor key={editableAssociation.id} relation={editableAssociation}
                    source={classes.find(c => c.displayId === editableAssociation.fromDisplayId)?.name || ''}
                    target={classes.find(c => c.displayId === editableAssociation.toDisplayId)?.name || ''}
                    close={() => setEditingRelation(null)} save={updated => {
                        setRelations(prev => prev.map(r => r.id === updated.id ? updated : r));
                        scheduleAutoSave();
                        socketService.sendDiagramUpdate({ projectId: Number(projectId), userId: Number(localStorage.getItem('userId')),
                            changeType: 'edit_relation', diagramData: { relation: updated }, timestamp: new Date().toISOString() });
                        setEditingRelation(null);
                    }} />}

                <ValidationWorkspace
                    onDiagramChange={update => applyServerUpdate.current(update)}
                    onEditRelation={setEditingRelation}
                    key={projectId}
                    projectId={projectId ?? ''}
                    savedRevision={savedRevision}
                    role={myRole}
                    classes={classes}
                    relations={relations}
                    graph={graph}
                    paper={paper}
                    open={dock === 'validation'}
                    onOpenChange={value => setDock(value ? 'validation' : null)}
                    showToggle={false}
                    onSummary={setValidationSummary}
                />

                {/* Riel de paneles */}
                <div className="canvas-rail" role="toolbar" aria-label="Paneles del editor">
                    <button
                        type="button"
                        className={`rail-btn${dock === 'validation' ? ' active' : ''}`}
                        onClick={() => toggleDock('validation')}
                        disabled={!canViewValidation}
                        title="Avisos y validación UML"
                    >
                        <ShieldAlert size={18} />
                        <span>Avisos</span>
                        {validationSummary.total > 0 && <em className="rail-badge">{validationSummary.total}</em>}
                    </button>
                    <button
                        type="button"
                        className={`rail-btn${dock === 'chat' ? ' active' : ''}`}
                        onClick={() => toggleDock('chat')}
                        title="Asistente IA"
                    >
                        <Bot size={18} />
                        <span>Asistente</span>
                    </button>
                    <button
                        type="button"
                        className={`rail-btn${dock === 'collab' ? ' active' : ''}`}
                        onClick={() => toggleDock('collab')}
                        title="Colaboradores del proyecto"
                    >
                        <Users size={18} />
                        <span>Equipo</span>
                    </button>
                    <button
                        type="button"
                        className={`rail-btn${dock === 'activity' ? ' active' : ''}`}
                        onClick={() => toggleDock('activity')}
                        title="Actividad del proyecto"
                    >
                        <History size={18} />
                        <span>Actividad</span>
                    </button>
                    {myRole !== 'vista' && (
                        <button
                            type="button"
                            className={`rail-btn${dock === 'audio' ? ' active' : ''}`}
                            onClick={() => toggleDock('audio')}
                            title="Asistente de voz"
                        >
                            <Mic size={18} />
                            <span>Voz IA</span>
                        </button>
                    )}
                </div>

                {/* Panel: Asistente IA */}
                {dock === 'chat' && (
                    <section className="side-dock" aria-label="Asistente IA">
                        <header className="side-dock-head">
                            <div className="side-dock-title">
                                <span className="side-dock-icon"><Bot size={17} /></span>
                                <div>
                                    <strong>Asistente IA</strong>
                                    <small>Guía paso a paso para tu diagrama</small>
                                </div>
                            </div>
                            <button type="button" className="side-dock-close" aria-label="Cerrar asistente" onClick={() => setDock(null)}><X size={16} /></button>
                        </header>
                        <div className="side-dock-body no-pad chat">
                            <ChatBotPanel />
                        </div>
                    </section>
                )}

                {/* Panel: Colaboradores */}
                {dock === 'collab' && (
                    <section className="side-dock" aria-label="Colaboradores">
                        <header className="side-dock-head">
                            <div className="side-dock-title">
                                <span className="side-dock-icon"><Users size={17} /></span>
                                <div>
                                    <strong>Equipo</strong>
                                    <small>{isOwner ? 'Eres el creador del proyecto' : 'Miembros con acceso'}</small>
                                </div>
                            </div>
                            <div style={{ display: 'flex', gap: 4 }}>
                                <button type="button" className="side-dock-close" aria-label="Actualizar colaboradores" title="Actualizar" onClick={() => void loadServerCollaborators()}><RefreshCw size={15} /></button>
                                <button type="button" className="side-dock-close" aria-label="Cerrar colaboradores" onClick={() => setDock(null)}><X size={16} /></button>
                            </div>
                        </header>
                        <div className="side-dock-body">
                            <div className="collab-list">
                                {serverCollabs.length === 0 && <div className="empty">Sin colaboradores aún.</div>}
                                {serverCollabs.map(c => {
                                    const isCreatorRow = !!c.isCreator;
                                    return (
                                        <div key={c.userId} className="collab-item">
                                            <div className="collab-person">
                                                <span className="collab-avatar" aria-hidden="true">{(c.name || 'C').trim().charAt(0).toUpperCase()}</span>
                                                <div>
                                                    <div className="name">{c.name || 'Colaborador'}</div>
                                                    <div className="meta">{c.email || 'Sin email'}</div>
                                                </div>
                                            </div>
                                            <div className="collab-controls">
                                                {isCreatorRow ? (
                                                    <span className="role-pill creador">Creador</span>
                                                ) : (
                                                    <select
                                                        value={c.role}
                                                        disabled={!isOwner}
                                                        aria-label={`Rol de ${c.name || 'colaborador'}`}
                                                        onChange={async (e) => {
                                                            const newRole = e.target.value as 'editor' | 'vista';
                                                            try {
                                                                await projectApi.updateCollaboratorRole(Number(projectId), c.userId, newRole);
                                                                addActivity(String(projectId), { type: 'note', message: `Rol de ${c.name} cambiado a ${newRole}`, by: undefined });
                                                                await loadServerCollaborators();
                                                                notify('Rol actualizado correctamente.', 'success');
                                                            } catch (err: unknown) {
                                                                console.error('No se pudo actualizar el rol:', err);
                                                                notify('No se pudo actualizar el rol. ¿Eres el creador del proyecto?', 'error');
                                                            }
                                                        }}
                                                    >
                                                        <option value='editor'>Editor</option>
                                                        <option value='vista'>Vista</option>
                                                    </select>
                                                )}
                                                {isOwner && !isCreatorRow && (
                                                    <button
                                                        type="button"
                                                        className='icon danger'
                                                        title={`Quitar a ${c.name || 'colaborador'}`}
                                                        onClick={async () => {
                                                            if (!projectId) return;
                                                            if (!confirm(`¿Quitar a ${c.name} del proyecto?`)) return;
                                                            try {
                                                                await projectApi.removeCollaborator(Number(projectId), c.userId);
                                                                addActivity(String(projectId), { type: 'note', message: `Se removió a ${c.name} del proyecto`, by: undefined });
                                                                await loadServerCollaborators();
                                                                notify('Colaborador removido del proyecto.', 'success');
                                                            } catch (err) {
                                                                console.error('Error removiendo colaborador:', err);
                                                                notify('No se pudo remover al colaborador.', 'error');
                                                            }
                                                        }}
                                                    ><Trash2 size={14} /></button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                            {isOwner && (
                                <div className='collab-form'>
                                    <label className="dsb-field">
                                        <span>Correo del colaborador</span>
                                        <input placeholder='correo@ejemplo.com' type="email" value={collabDraft.email} onChange={e => setCollabDraft(d => ({ ...d, email: e.target.value }))} />
                                    </label>
                                    <label className="dsb-field">
                                        <span>Permiso</span>
                                        <select value={collabDraft.role} onChange={e => setCollabDraft(d => ({ ...d, role: e.target.value as any }))}>
                                            <option value='editor'>Editor</option>
                                            <option value='vista'>Vista</option>
                                        </select>
                                    </label>
                                    <button type="button" className='ai-btn primary' onClick={async () => {
                                        const pidRaw = (typeof projectId !== 'undefined' && projectId) ? projectId : getActiveProjectId();
                                        if (!pidRaw || !collabDraft.email?.trim()) {
                                            notify('Ingresa el correo del usuario a invitar y asegúrate de estar en un proyecto válido.', 'error');
                                            return;
                                        }
                                        const pidNum = Number(pidRaw);
                                        if (Number.isNaN(pidNum) || pidNum <= 0) {
                                            notify('ID de proyecto inválido. Recarga la página o abre el proyecto desde el panel de proyectos.', 'error');
                                            return;
                                        }
                                        const token = localStorage.getItem('token');
                                        if (!token) {
                                            notify('No estás autenticado. Inicia sesión antes de invitar colaboradores.', 'error');
                                            return;
                                        }
                                        try {
                                            const permisos = await invitationApi.getPermissions();
                                            const roleLower = collabDraft.role?.toLowerCase() || 'editor';
                                            let permisoEncontrado = permisos.find(p => (p.nombre || '').toLowerCase().includes(roleLower));
                                            if (!permisoEncontrado) permisoEncontrado = permisos[0];
                                            const permisoId = permisoEncontrado ? permisoEncontrado.id : 2;
                                            await invitationApi.sendInvitation({ projectId: pidNum, toUserEmail: collabDraft.email.trim(), permissionId: permisoId, mensaje: `Invitación para colaborar como ${collabDraft.role}` });
                                            addActivity(String(pidNum), { type: 'note', message: `Invitación enviada a ${collabDraft.email.trim()} como ${collabDraft.role}`, by: undefined });
                                            setActivities(getActivities(String(pidNum)));
                                            setCollabDraft({ name: '', email: '', role: 'editor' });
                                            dispatch(fetchSentInvitations() as any);
                                            dispatch(fetchReceivedInvitations() as any);
                                            await loadServerCollaborators();
                                            notify('Invitación enviada correctamente.', 'success');
                                        } catch (err: any) {
                                            console.error('Error enviando invitación:', err);
                                            const status = err?.response?.status;
                                            if (status === 403) {
                                                notify('No tienes permisos para invitar: solo el creador puede enviar invitaciones.', 'error');
                                            } else if (status === 404) {
                                                notify('Usuario destinatario no encontrado. El correo debe corresponder a un usuario registrado.', 'error');
                                            } else {
                                                notify('No se pudo enviar la invitación. Revisa la consola para más detalles.', 'error');
                                            }
                                        }
                                    }}>Enviar invitación</button>
                                </div>
                            )}
                        </div>
                    </section>
                )}

                {/* Panel: Actividad */}
                {dock === 'activity' && (
                    <section className="side-dock" aria-label="Actividad del proyecto">
                        <header className="side-dock-head">
                            <div className="side-dock-title">
                                <span className="side-dock-icon"><History size={17} /></span>
                                <div>
                                    <strong>Actividad</strong>
                                    <small>Cambios recientes del proyecto</small>
                                </div>
                            </div>
                            <button type="button" className="side-dock-close" aria-label="Cerrar actividad" onClick={() => setDock(null)}><X size={16} /></button>
                        </header>
                        <div className="side-dock-body">
                            {activities.length === 0 && <div className="empty">Aún no hay actividad.</div>}
                            <div className="activity-list">
                                {activities.map(a => (
                                    <div key={a.id} className="activity-item">
                                        <div className="meta-time">{new Date(a.at).toLocaleString()}</div>
                                        <div className="message">{a.message}</div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </section>
                )}

                {/* Panel: Asistente de voz */}
                {dock === 'audio' && myRole !== 'vista' && (
                    <section className="side-dock" aria-label="Asistente de voz">
                        <header className="side-dock-head">
                            <div className="side-dock-title">
                                <span className="side-dock-icon"><Mic size={17} /></span>
                                <div>
                                    <strong>Asistente de voz</strong>
                                    <small>Dicta una acción para el diagrama</small>
                                </div>
                            </div>
                            <button type="button" className="side-dock-close" aria-label="Cerrar asistente de voz" onClick={() => setDock(null)}><X size={16} /></button>
                        </header>
                        <div className="side-dock-body">
                            <AudioIAPage />
                        </div>
                    </section>
                )}

                {/* Controles de zoom */}
                <div className="zoom-controls">
                    <button type="button" className="zoom-btn" onClick={() => zoomBy(-0.1)} title="Alejar" aria-label="Alejar"><Minus size={15} /></button>
                    <span className="zoom-level">{Math.round(scale * 100)}%</span>
                    <button type="button" className="zoom-btn" onClick={() => zoomBy(0.1)} title="Acercar" aria-label="Acercar"><Plus size={15} /></button>
                    <button type="button" className="zoom-btn fit" onClick={fitDiagramToView} title="Ajustar el diagrama a la pantalla" aria-label="Ajustar a pantalla"><Maximize2 size={15} /></button>
                </div>
            </div>

            {/* Modal de edición de clase */}
            {editModal.visible && (
                <div className="modal-overlay">
                    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="class-modal-title">
                        <header className="modal-head">
                            <div>
                                <span className="modal-eyebrow">{editingClass ? `Clase #${editingClass.displayId}` : 'Clase UML'}</span>
                                <h3 id="class-modal-title">Editar clase UML</h3>
                            </div>
                            <button type="button" className="modal-close" onClick={() => setEditModal({ ...editModal, visible: false })} aria-label="Cerrar"><X size={17} /></button>
                        </header>
                        <form onSubmit={e => {
                            e.preventDefault();
                            if (!(myRole === 'creador' || myRole === 'editor')) {
                                notify('No tienes permisos para editar esta clase.', 'error');
                                return;
                            }
                            const attrsText = editModal.attributesArr
                                .filter(it => it.name.trim())
                                .map(it => `${it.name.trim()}: ${it.type.trim() || 'Any'}`);
                            const methodsText = editModal.methodsArr
                                .filter(it => it.name.trim())
                                .map(it => `${it.name.trim()}(): ${it.returns.trim() || 'void'}`);
                            const newLabelText = `${editModal.title}\n-----------------------\n${attrsText.join('\n')}\n-----------------------\n${methodsText.join('\n')}`;
                            const fontSize = 15;
                            const paddingX = 40;
                            const paddingY = 60;
                            const lines = newLabelText.split('\n');
                            let maxLineWidth = 0;
                            lines.forEach(line => {
                                const { width } = measureText(line, fontSize);
                                if (width > maxLineWidth) maxLineWidth = width;
                            });
                            const width = Math.max(CLASS_MIN_WIDTH, maxLineWidth + paddingX);
                            const height = Math.max(classNodeHeight(attrsText.length + methodsText.length), fontSize * lines.length + paddingY);

                            editModal.element.resize(width, height);
                            editModal.element.attr(buildClassAttrs(
                                editModal.title,
                                classes.find(c => c.element === editModal.element)?.displayId ?? 0,
                                [...attrsText, ...methodsText],
                                width
                            ));
                            editModal.element.markup = buildClassMarkup(width, true);
                            clampElementInside(editModal.element);

                            setClasses(prev => prev.map(c => c.element === editModal.element ? {
                                ...c,
                                name: editModal.title,
                                attributes: attrsText,
                                methods: methodsText,
                                stereotype: editModal.stereotype.trim() || undefined,
                                abstract: editModal.abstract
                            } : c));

                            setEditModal({ ...editModal, visible: false });
                            scheduleAutoSave();
                            try {
                                const pid = projectId ? Number(projectId) : getActiveProjectId();
                                const cls = classes.find(c => c.element === editModal.element);
                                const displayId = cls?.displayId;
                                if (pid && displayId != null) {
                                    const attrs: UMLAttribute[] = attrsText.map(parseAttrString);
                                    const methods: UMLMethod[] = methodsText.map(parseMethodString);
                                    let size: { width: number; height: number } | undefined;
                                    try { const s = editModal.element.size ? editModal.element.size() : undefined; if (s) size = { width: s.width, height: s.height }; } catch { }
                                    const payload: DiagramUpdate = {
                                        projectId: Number(pid),
                                        userId: Number(localStorage.getItem('userId') || 0),
                                        diagramData: { displayId, name: editModal.title, attributes: attrs, methods, size,
                                            stereotype: editModal.stereotype.trim(), abstract: editModal.abstract },
                                        changeType: 'edit_element',
                                        elementId: displayId,
                                        timestamp: new Date().toISOString()
                                    };
                                    socketService.sendDiagramUpdate(payload);
                                }
                            } catch { }
                        }}>
                            <label className="modal-field">
                                <span>Nombre de la clase</span>
                                <input type="text" value={editModal.title} onChange={e => setEditModal({ ...editModal, title: e.target.value })} placeholder="NombreDeLaClase" />
                            </label>
                            <div className="dsb-grid-2">
                                <label className="modal-field">
                                    <span>Estereotipo</span>
                                    <input type="text" value={editModal.stereotype} onChange={e => setEditModal({ ...editModal, stereotype: e.target.value })} placeholder="Ej. entidad, interfaz" />
                                </label>
                                <label className="modal-field modal-checkbox-field">
                                    <input type="checkbox" checked={editModal.abstract} onChange={e => setEditModal({ ...editModal, abstract: e.target.checked })} />
                                    <span>Clase abstracta</span>
                                </label>
                            </div>

                            <div className="modal-section">
                                <div className="modal-section-head">
                                    <h4>Atributos</h4>
                                    <button type="button" className="chip-btn" onClick={() => setEditModal(m => ({ ...m, attributesArr: [...m.attributesArr, { name: '', type: '' }] }))}>
                                        <Plus size={13} /> Agregar
                                    </button>
                                </div>
                                {editModal.attributesArr.length === 0 && <div className="modal-empty">Sin atributos. Agrega al menos uno.</div>}
                                {editModal.attributesArr.map((attr, idx) => (
                                    <div key={idx} className="modal-row">
                                        <input placeholder="nombre" aria-label="Nombre del atributo" value={attr.name} onChange={e => setEditModal(m => {
                                            const arr = [...m.attributesArr];
                                            arr[idx] = { ...arr[idx], name: e.target.value };
                                            return { ...m, attributesArr: arr };
                                        })} />
                                        <input placeholder="tipo (String, Int…)" aria-label="Tipo del atributo" value={attr.type} onChange={e => setEditModal(m => {
                                            const arr = [...m.attributesArr];
                                            arr[idx] = { ...arr[idx], type: e.target.value };
                                            return { ...m, attributesArr: arr };
                                        })} />
                                        <button type="button" className="modal-row-delete" title="Eliminar atributo" aria-label="Eliminar atributo" onClick={() => setEditModal(m => ({ ...m, attributesArr: m.attributesArr.filter((_, i) => i !== idx) }))}>
                                            <Trash2 size={15} />
                                        </button>
                                    </div>
                                ))}
                            </div>

                            <div className="modal-section">
                                <div className="modal-section-head">
                                    <h4>Métodos</h4>
                                    <button type="button" className="chip-btn" onClick={() => setEditModal(m => ({ ...m, methodsArr: [...m.methodsArr, { name: '', returns: '' }] }))}>
                                        <Plus size={13} /> Agregar
                                    </button>
                                </div>
                                {editModal.methodsArr.length === 0 && <div className="modal-empty">Sin métodos. Son opcionales.</div>}
                                {editModal.methodsArr.map((mt, idx) => (
                                    <div key={idx} className="modal-row">
                                        <input placeholder="nombre" aria-label="Nombre del método" value={mt.name} onChange={e => setEditModal(m => {
                                            const arr = [...m.methodsArr];
                                            arr[idx] = { ...arr[idx], name: e.target.value };
                                            return { ...m, methodsArr: arr };
                                        })} />
                                        <input placeholder="retorna (void, String…)" aria-label="Tipo de retorno" value={mt.returns} onChange={e => setEditModal(m => {
                                            const arr = [...m.methodsArr];
                                            arr[idx] = { ...arr[idx], returns: e.target.value };
                                            return { ...m, methodsArr: arr };
                                        })} />
                                        <button type="button" className="modal-row-delete" title="Eliminar método" aria-label="Eliminar método" onClick={() => setEditModal(m => ({ ...m, methodsArr: m.methodsArr.filter((_, i) => i !== idx) }))}>
                                            <Trash2 size={15} />
                                        </button>
                                    </div>
                                ))}
                            </div>

                            <footer className="modal-foot">
                                <button type="button" className="btn-ghost" onClick={() => setEditModal({ ...editModal, visible: false })}>Cancelar</button>
                                <button type="submit" className="btn-save">Guardar cambios</button>
                            </footer>
                        </form>
                    </div>
                </div>
            )}

            {/* Avisos flotantes */}
            {toasts.length > 0 && (
                <div className="toast-stack" role="status" aria-live="polite">
                    {toasts.map(t => (
                        <div key={t.id} className={`toast ${t.kind}`}>
                            <span className="toast-icon">{t.kind === 'success' ? '✓' : t.kind === 'error' ? '!' : 'i'}</span>
                            <span className="toast-message">{t.message}</span>
                            <button type="button" className="toast-close" onClick={() => dismissToast(t.id)} aria-label="Cerrar aviso"><X size={13} /></button>
                        </div>
                    ))}
                </div>
            )}

            {/* Modal de Importar Imagen */}
            <ImportImageModal
                isOpen={showImportImageModal}
                onClose={() => setShowImportImageModal(false)}
                onUpload={handleUploadImage}
                onAnalyzeWithAI={handleAnalyzeImageWithAI}
            />
        </div>
    )
}

export default ConnectedDiagramPage;

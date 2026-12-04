import React, { useEffect, useMemo, useState } from 'react';
 
import { useNavigate } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import {
  Box,
  Typography,
  Button,
  Card,
  CardContent,
  CardActions,
  Fab,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Alert,
  CircularProgress,
  InputAdornment,
  Stack,
  Chip,
  MenuItem,
  Select,
  FormControl,
  InputLabel,
  Tooltip,
  IconButton
} from '@mui/material';
import { Add as AddIcon, DeleteOutline as DeleteIcon, Search as SearchIcon, Sort as SortIcon, Autorenew as AutorenewIcon } from '@mui/icons-material';
import Navbar from '../components/navbar/Navbar';
import { createProject, getUserProjects, deleteProject } from '../store/userSlice';
import type { RootState } from '../store/store';
import type { Project } from '../api/projectApi';
import '../styles/ProjectDashboard.css';

const MAX_PROJECT_DESCRIPTION_LENGTH = 1200;

const ProjectDashboard: React.FC = () => {
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { user } = useSelector((state: RootState) => state.auth);
  const { projects, loading, error } = useSelector((state: RootState) => state.user);

  const [openDialog, setOpenDialog] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [projectDescription, setProjectDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'created_desc' | 'name_asc'>('created_desc');

  useEffect(() => {
    if (user) {
      dispatch(getUserProjects() as any);
    }
  }, [dispatch, user]);

  const { mine, shared } = useMemo(() => {
    const list = projects || [];
    const q = query.trim().toLowerCase();
    const filtered = q
      ? list.filter(p => (p.name?.toLowerCase().includes(q) || p.description?.toLowerCase().includes(q)))
      : list;
    const sorted = [...filtered].sort((a, b) => {
      if (sortBy === 'name_asc') return (a.name || '').localeCompare(b.name || '');
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
    const mine = sorted.filter(p => user && p.creator_id === user.id);
    const shared = sorted.filter(p => !user || p.creator_id !== user.id);
    return { mine, shared };
  }, [projects, query, sortBy, user]);

  const handleCreateProject = async () => {
    if (!projectName.trim()) return;
    setCreating(true);
    try {
      const resultAction = await dispatch(createProject({
        titulo: projectName,
        descripcion: projectDescription.trim()
      }) as any);
      if (createProject.fulfilled.match(resultAction)) {
        setOpenDialog(false);
        setProjectName('');
        setProjectDescription('');
        dispatch(getUserProjects() as any);
      }
    } catch (error) {
      console.error('Error creating project:', error);
    } finally {
      setCreating(false);
    }
  };

  const handleOpenProject = (projectId: number) => {
    navigate(`/diagram/${projectId}`);
  };

  const askDeleteProject = (project: Project) => {
    setProjectToDelete(project);
    setDeleteError(null);
    setDeleteDialogOpen(true);
  };

  const handleDeleteProject = async () => {
    if (!projectToDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const resultAction = await dispatch(deleteProject(projectToDelete.id) as any);
      if (deleteProject.fulfilled.match(resultAction)) {
        setDeleteDialogOpen(false);
        setProjectToDelete(null);
      } else if (deleteProject.rejected.match(resultAction)) {
        setDeleteError(resultAction.error?.message || 'No se pudo eliminar el proyecto');
      }
    } catch (e: any) {
      setDeleteError(e?.message || 'No se pudo eliminar el proyecto');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box className="dashboard-page">
      <Navbar />
      <main className="dashboard-main">
        <section className="dashboard-hero">
          <div className="dashboard-hero-copy">
            <span className="dashboard-eyebrow">ESPACIO DE TRABAJO</span>
            <h1>Mis proyectos UML</h1>
            <p>Diseña, valida y convierte tus diagramas en soluciones listas para desarrollar.</p>
          </div>
          <div className="dashboard-hero-actions">
            <button type="button" className="dashboard-primary-button" onClick={() => setOpenDialog(true)}>
              <AddIcon fontSize="small" /> Nuevo proyecto
            </button>
          </div>
        </section>

        <section className="dashboard-stats" aria-label="Resumen de proyectos">
          <article>
            <span className="dashboard-stat-label">Mis proyectos</span>
            <strong>{mine.length}</strong>
          </article>
          <article>
            <span className="dashboard-stat-label">Compartidos</span>
            <strong>{shared.length}</strong>
          </article>
          <article>
            <span className="dashboard-stat-label">Total</span>
            <strong>{projects.length}</strong>
          </article>
        </section>

        <section className="dashboard-toolbar" aria-label="Herramientas de proyectos">
          <div className="dashboard-toolbar-search">
            <TextField
              placeholder="Buscar proyectos..."
              size="small"
              fullWidth
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              InputProps={{ startAdornment: (<InputAdornment position="start"><SearchIcon /></InputAdornment>) }}
            />
          </div>
          <div className="dashboard-toolbar-controls">
            <FormControl sx={{ minWidth: 200 }} size="medium">
              <InputLabel id="sort-by-label">Ordenar por</InputLabel>
              <Select
                labelId="sort-by-label"
                label="Ordenar por"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                startAdornment={<InputAdornment position="start"><SortIcon /></InputAdornment>}
              >
                <MenuItem value={'created_desc'}>Más recientes</MenuItem>
                <MenuItem value={'name_asc'}>Nombre (A-Z)</MenuItem>
              </Select>
            </FormControl>
            <Tooltip title="Actualizar proyectos">
              <IconButton className="dashboard-refresh" onClick={() => dispatch(getUserProjects() as any)} aria-label="Actualizar proyectos">
                <AutorenewIcon />
              </IconButton>
            </Tooltip>
          </div>
        </section>

        {error && (<Alert severity="error" sx={{ mb: 3 }}>{error}</Alert>)}

        <section className="dashboard-project-section">
          <header className="dashboard-section-heading">
            <div>
              <span>PROPIOS</span>
              <h2>Mis proyectos</h2>
            </div>
            <Chip className="dashboard-count-chip" label={mine.length} size="small" />
          </header>
          {mine.length === 0 ? (
            <Box className="dashboard-empty">No tienes proyectos propios aún.</Box>
          ) : (
            <div className="dashboard-project-grid">
              {mine.map((project: Project) => (
                <Card key={`mine-${project.id}`} className="dashboard-project-card" onClick={() => handleOpenProject(project.id)}>
                  <CardContent className="dashboard-project-card-content">
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                      <div className="dashboard-card-icon">UML</div>
                      <Chip className="dashboard-role-chip" size="small" label="Propietario" color="primary" />
                    </Stack>
                    <Typography className="dashboard-card-title" variant="h6" component="h3" noWrap>{project.name}</Typography>
                    <Typography className="dashboard-card-description" variant="body2">{project.description || 'Sin descripción disponible'}</Typography>
                    <Typography className="dashboard-card-date" variant="caption">Creado el {new Date(project.created_at).toLocaleDateString('es-BO', { day: '2-digit', month: 'short', year: 'numeric' })}</Typography>
                  </CardContent>
                  <CardActions className="dashboard-card-actions">
                    <Button className="dashboard-open-button" size="small" variant="contained" onClick={(e) => { e.stopPropagation(); handleOpenProject(project.id); }}>Abrir</Button>
                    <Button size="small" variant="text" onClick={(e) => { e.stopPropagation(); navigate(`/generate/${project.id}`); }}>Backend</Button>
                    <Button size="small" variant="text" onClick={(e) => { e.stopPropagation(); navigate(`/generate-frontend/${project.id}`); }}>Flutter</Button>
                    <Tooltip title="Eliminar proyecto">
                      <IconButton className="dashboard-delete-button" onClick={(e) => { e.stopPropagation(); askDeleteProject(project); }} aria-label={`Eliminar ${project.name}`}>
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </CardActions>
                </Card>
              ))}
            </div>
          )}
        </section>

        <section className="dashboard-project-section">
          <header className="dashboard-section-heading">
            <div>
              <span>COLABORACIÓN</span>
              <h2>Compartidos conmigo</h2>
            </div>
            <Chip className="dashboard-count-chip" label={shared.length} size="small" />
          </header>
          {shared.length === 0 ? (
            <Box className="dashboard-empty">Aún no tienes proyectos compartidos.</Box>
          ) : (
            <div className="dashboard-project-grid">
              {shared.map((project: Project) => (
                <Card key={`shared-${project.id}`} className="dashboard-project-card shared" onClick={() => handleOpenProject(project.id)}>
                  <CardContent className="dashboard-project-card-content">
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                      <div className="dashboard-card-icon">UML</div>
                      <Chip className="dashboard-role-chip shared" size="small" label="Compartido" />
                    </Stack>
                    <Typography className="dashboard-card-title" variant="h6" component="h3" noWrap>{project.name}</Typography>
                    <Typography className="dashboard-card-description" variant="body2">{project.description || 'Sin descripción disponible'}</Typography>
                    <Typography className="dashboard-card-date" variant="caption">Creado el {new Date(project.created_at).toLocaleDateString('es-BO', { day: '2-digit', month: 'short', year: 'numeric' })}</Typography>
                  </CardContent>
                  <CardActions className="dashboard-card-actions">
                    <Button className="dashboard-open-button" size="small" variant="contained" onClick={(e) => { e.stopPropagation(); handleOpenProject(project.id); }}>Abrir</Button>
                    <Button size="small" variant="text" onClick={(e) => { e.stopPropagation(); navigate(`/generate/${project.id}`); }}>Backend</Button>
                    <Button size="small" variant="text" onClick={(e) => { e.stopPropagation(); navigate(`/generate-frontend/${project.id}`); }}>Flutter</Button>
                  </CardActions>
                </Card>
              ))}
            </div>
          )}
        </section>

        {projects.length === 0 && (
          <Box sx={{ textAlign: 'center', py: 6 }}>
            <Typography variant="h6" color="text.secondary" gutterBottom>No tienes proyectos aún</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Crea tu primer proyecto UML para comenzar</Typography>
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpenDialog(true)}>Crear proyecto</Button>
          </Box>
        )}

        <Fab className="dashboard-fab" color="primary" aria-label="Crear proyecto" onClick={() => setOpenDialog(true)}>
          <AddIcon />
        </Fab>

        <Dialog open={openDialog} onClose={() => setOpenDialog(false)} maxWidth="sm" fullWidth>
          <DialogTitle>Crear proyecto UML</DialogTitle>
          <DialogContent>
            <TextField autoFocus margin="dense" label="Nombre del proyecto" fullWidth variant="outlined" value={projectName} onChange={(e) => setProjectName(e.target.value)} sx={{ mb: 2 }} />
            <TextField
              margin="dense" label="Descripción del tema (opcional)" fullWidth multiline rows={4} variant="outlined"
              value={projectDescription} onChange={e => setProjectDescription(e.target.value)}
              slotProps={{ htmlInput: { maxLength: MAX_PROJECT_DESCRIPTION_LENGTH } }}
              placeholder="Ejemplo: Una biblioteca presta libros a socios. Cada préstamo pertenece a un socio y registra los ejemplares entregados."
              helperText="Describe qué modelas y las reglas principales. El validador enviará este texto a OpenAI para revisar el diagrama."
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpenDialog(false)}>Cancelar</Button>
            <Button onClick={handleCreateProject} variant="contained" disabled={!projectName.trim() || creating}>{creating ? <CircularProgress size={20} /> : 'Crear Proyecto'}</Button>
          </DialogActions>
        </Dialog>

        <Dialog open={deleteDialogOpen} onClose={() => (!deleting ? setDeleteDialogOpen(false) : null)} maxWidth="xs" fullWidth>
          <DialogTitle>Eliminar proyecto</DialogTitle>
          <DialogContent>
            {deleteError && (<Alert severity="error" sx={{ mb: 2 }}>{deleteError}</Alert>)}
            <Typography>¿Seguro que deseas eliminar el proyecto{projectToDelete ? ` "${projectToDelete.name}"` : ''}? Esta acción no se puede deshacer.</Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDeleteDialogOpen(false)} disabled={deleting}>Cancelar</Button>
            <Button onClick={handleDeleteProject} color="error" variant="contained" disabled={deleting}>{deleting ? <CircularProgress size={20} /> : 'Eliminar'}</Button>
          </DialogActions>
        </Dialog>
      </main>
    </Box>
  );
};

export default ProjectDashboard;

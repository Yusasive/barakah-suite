'use client';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useState } from 'react';
import { api, apiFile, saveFile } from '@/lib/api';
import { ExportRows } from '@/components/list-export';

interface FolderRow {
  id: string;
  name: string;
  parent_id: string | null;
}

interface DocumentRow {
  id: string;
  folder_id: string | null;
  folder_name: string | null;
  title: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  category: string;
  tags: string[];
  version: number;
  created_at: string;
  updated_at: string;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read selected file'));
    reader.readAsDataURL(file);
  });
}

export default function DocumentsPage() {
  const toast = useToast();
  const [folders, setFolders] = useState<FolderRow[]>([]);
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [folderFilter, setFolderFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [folderOpen, setFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');

  const [uploadOpen, setUploadOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [folderId, setFolderId] = useState('');
  const [category, setCategory] = useState('general');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const [versionTarget, setVersionTarget] = useState<DocumentRow | null>(null);
  const [versionFile, setVersionFile] = useState<File | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (folderFilter) qs.set('folderId', folderFilter);
      if (search.trim()) qs.set('search', search.trim());
      const res = await api<{ folders: FolderRow[]; documents: DocumentRow[] }>(
        `/documents${qs.toString() ? `?${qs.toString()}` : ''}`,
      );
      setFolders(res.folders);
      setDocuments(res.documents);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setLoading(false);
    }
  }, [folderFilter, search]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitFolder(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/documents/folders', { method: 'POST', body: { name: folderName.trim() } });
      toast('Folder created', 'success');
      setFolderOpen(false);
      setFolderName('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitUpload(e: FormEvent) {
    e.preventDefault();
    if (!selectedFile) {
      toast('Choose a file to upload', 'danger');
      return;
    }
    setBusy(true);
    try {
      const b64 = await readFileAsBase64(selectedFile);
      await api('/documents', {
        method: 'POST',
        body: {
          folderId: folderId || undefined,
          title: title.trim() || selectedFile.name,
          fileName: selectedFile.name,
          mimeType: selectedFile.type || 'application/octet-stream',
          contentBase64: b64,
          category,
        },
      });
      toast('Document uploaded', 'success');
      setUploadOpen(false);
      setTitle('');
      setSelectedFile(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function submitVersion(e: FormEvent) {
    e.preventDefault();
    if (!versionTarget || !versionFile) return;
    setBusy(true);
    try {
      const b64 = await readFileAsBase64(versionFile);
      await api(`/documents/${versionTarget.id}/versions`, {
        method: 'POST',
        body: {
          fileName: versionFile.name,
          mimeType: versionFile.type || versionTarget.mime_type,
          contentBase64: b64,
        },
      });
      toast(`Uploaded v${versionTarget.version + 1} of "${versionTarget.title}"`, 'success');
      setVersionTarget(null);
      setVersionFile(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function downloadDoc(doc: DocumentRow) {
    try {
      const { blob, fileName } = await apiFile(`/documents/${doc.id}/download`);
      saveFile(blob, fileName || doc.file_name);
    } catch (err) {
      toast((err as Error).message, 'danger');
    }
  }

  return (
    <>
      <PageHead
        title="Documents Repository"
        sub="Organise company folders, upload policies and contracts up to 5 MB, and track version history."
        actions={
          <div className="actions">
            <ExportRows
              label="Export list"
              fileName="documents"
              rows={documents}
              columns={[
                { title: 'Title', value: (r) => r.title },
                { title: 'File', value: (r) => r.file_name },
                { title: 'Folder', value: (r) => r.folder_name },
                { title: 'Category', value: (r) => r.category },
                { title: 'Tags', value: (r) => r.tags.join('; ') },
                { title: 'Version', value: (r) => r.version },
                { title: 'Size (KB)', value: (r) => Math.round(r.size_bytes / 1024) },
                { title: 'Updated', value: (r) => r.updated_at.slice(0, 10) },
              ]}
            />
            <Button variant="secondary" onClick={() => setFolderOpen(true)}>
              New folder
            </Button>
            <Button onClick={() => setUploadOpen(true)}>Upload document</Button>
          </div>
        }
      />

      <Card>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
          style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}
        >
          <SelectField
            label="Folder"
            value={folderFilter}
            onChange={(e) => setFolderFilter(e.target.value)}
          >
            <option value="">All folders</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Search title or filename"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button type="submit" variant="secondary">
            Filter
          </Button>
        </form>
      </Card>

      {loading && <Skeleton lines={5} />}

      {!loading && documents.length === 0 && (
        <EmptyState title="No documents uploaded">
          Create a folder or upload your first business document above.
        </EmptyState>
      )}

      {!loading && documents.length > 0 && (
        <Card>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Title</th>
                  <th>File</th>
                  <th>Folder</th>
                  <th>Category</th>
                  <th>Version</th>
                  <th className="num">Size</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {documents.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <strong>{d.title}</strong>
                    </td>
                    <td>{d.file_name}</td>
                    <td>{d.folder_name ?? 'Root'}</td>
                    <td>
                      <Badge tone="info">{d.category}</Badge>
                    </td>
                    <td>
                      <Badge tone="neutral">v{d.version}</Badge>
                    </td>
                    <td className="num">{(d.size_bytes / 1024).toFixed(1)} KB</td>
                    <td>
                      <div className="actions">
                        <Button small variant="secondary" onClick={() => void downloadDoc(d)}>
                          Download
                        </Button>
                        <Button
                          small
                          variant="secondary"
                          onClick={() => {
                            setVersionTarget(d);
                            setVersionFile(null);
                          }}
                        >
                          New version
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={folderOpen} onClose={() => setFolderOpen(false)} title="Create document folder">
        <form onSubmit={submitFolder} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Folder name"
            required
            value={folderName}
            onChange={(e) => setFolderName(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setFolderOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Create folder
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={uploadOpen} onClose={() => setUploadOpen(false)} title="Upload document">
        <form onSubmit={submitUpload} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Document title"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <div className="form-row">
            <SelectField
              label="Folder"
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
            >
              <option value="">Root</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="general">General</option>
              <option value="policy">Policy</option>
              <option value="contract">Contract</option>
              <option value="compliance">Compliance / CAC</option>
              <option value="qhse">QHSE</option>
            </SelectField>
          </div>
          <div className="field">
            <label htmlFor="doc-file-input">File (max 5 MB)</label>
            <input
              id="doc-file-input"
              type="file"
              required
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                setSelectedFile(e.target.files?.[0] ?? null)
              }
            />
          </div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Upload
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(versionTarget)}
        onClose={() => setVersionTarget(null)}
        title={`Upload new version · ${versionTarget?.title ?? ''}`}
      >
        <form onSubmit={submitVersion} style={{ display: 'grid', gap: 12 }}>
          <div className="field">
            <label htmlFor="ver-file-input">Replacement file (max 5 MB)</label>
            <input
              id="ver-file-input"
              type="file"
              required
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                setVersionFile(e.target.files?.[0] ?? null)
              }
            />
          </div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setVersionTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save version
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

import { CONSENT_TYPES, ManifestModel } from './data/manifest-model.js';
import {
  openManifest, saveManifest, previewManifest, publishManifest, setToken, fetchActionsConfig,
} from './data/da-sheet-adapter.js';
import { setExtendedActions } from './data/actions-registry.js';
import { renderFileBrowser } from './ui/file-browser.js';
import { renderToolbar, setButtonLoading } from './ui/toolbar.js';
import { renderTabNav } from './ui/tab-nav.js';
import { renderPlaceholdersTab } from './ui/placeholders-tab.js';
import { renderExperiencesTab } from './ui/experiences-tab.js';
import { renderStatusBar, setStatus } from './ui/status-bar.js';
import { showToast } from './ui/toast.js';

let model = ManifestModel.createNew();
let statusBar;
let sdk = {};
let tabs = {};
let appContainer;
let previewBtn;
let publishBtn;

function getOrgSite() {
  const { org, repo } = sdk.context || {};
  return { org: org || '', site: repo || '' };
}

/* ---- New Manifest Modal ---- */

function showNewManifestDialog(prefillPath, onConfirm) {
  // Prevent duplicate dialogs
  if (document.querySelector('.mep-new-manifest-dialog')) return;

  const overlay = document.createElement('div');
  overlay.className = 'mep-dialog-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'mep-dialog mep-new-manifest-dialog';

  const h3 = document.createElement('h3');
  h3.textContent = 'New Manifest';

  // Location field
  const locationField = document.createElement('div');
  locationField.className = 'mep-field';
  const locationLabel = document.createElement('label');
  locationLabel.className = 'mep-field-label';
  locationLabel.textContent = 'Location (folder)';
  const locationInput = document.createElement('input');
  locationInput.className = 'mep-input';
  locationInput.type = 'text';
  locationInput.placeholder = 'e.g., fragments/tests';
  locationInput.value = prefillPath || '';
  locationField.append(locationLabel, locationInput);

  // Name field
  const nameField = document.createElement('div');
  nameField.className = 'mep-field';
  const nameLabel = document.createElement('label');
  nameLabel.className = 'mep-field-label';
  nameLabel.textContent = 'Name (no extension)';
  const nameInput = document.createElement('input');
  nameInput.className = 'mep-input';
  nameInput.type = 'text';
  nameInput.placeholder = 'my-manifest';
  nameField.append(nameLabel, nameInput);

  const errorMsg = document.createElement('p');
  errorMsg.className = 'mep-dialog-error';
  errorMsg.style.cssText = 'color:var(--mep-danger);font-size:12px;margin-top:4px;display:none';

  const actions = document.createElement('div');
  actions.className = 'mep-dialog-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'mep-btn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => overlay.remove());

  const createBtn = document.createElement('button');
  createBtn.className = 'mep-btn mep-btn-primary';
  createBtn.textContent = 'Create';
  createBtn.addEventListener('click', () => {
    const name = nameInput.value.trim();
    if (!name) {
      errorMsg.textContent = 'Name is required.';
      errorMsg.style.display = '';
      nameInput.focus();
      return;
    }
    const folder = locationInput.value.trim().replace(/^\/|\/$/g, '');
    const filePath = folder ? `${folder}/${name}.json` : `${name}.json`;
    overlay.remove();
    onConfirm(filePath);
  });

  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') overlay.remove();
    if (e.key === 'Enter' && document.activeElement !== cancelBtn) createBtn.click();
  });

  actions.append(cancelBtn, createBtn);
  dialog.append(h3, locationField, nameField, errorMsg, actions);
  overlay.append(dialog);
  document.body.append(overlay);

  requestAnimationFrame(() => nameInput.focus());
}

/* ---- File browser ---- */

function showFileBrowser() {
  appContainer.innerHTML = '';
  const { org, site } = getOrgSite();
  const context = sdk.shellContext || sdk.context || {};
  const appUrl = context.path
    ? new URL(
      `/app/${context.org}/${context.repo}/${context.path}`,
      'https://da.live',
    )
    : new URL(window.location.href);
  if (context.path) {
    appUrl.search = context.search || window.location.search;
    appUrl.hash = context.hash || window.location.hash;
  }
  renderFileBrowser(appContainer, {
    org,
    site,
    startPath: '',
    getOpenUrl: (path) => {
      const url = new URL(appUrl);
      url.searchParams.set('org', org);
      url.searchParams.set('repo', site);
      url.searchParams.set('path', path);
      return url.href;
    },
    onOpen: (path) => handleOpen(path),
    onNew: (filePath) => {
      // eslint-disable-next-line no-restricted-globals, no-alert
      if (model.dirty && !confirm('Discard unsaved changes?')) return;
      model = ManifestModel.createNew();
      model.filePath = filePath;
      renderEditor();
    },
  });
}

/* ---- Editor actions ---- */

/**
 * Saves the current model to DA without any toast — the toast lifecycle
 * belongs to whichever button action (Save, Preview, Publish) triggered
 * this, since Preview/Publish also save first as an internal step and
 * shouldn't flash their own separate "Saving…" toast on top of that.
 */
async function saveModel() {
  const { org, site } = getOrgSite();
  const savingModel = model;
  savingModel.endExperienceEdit();
  const savedState = savingModel.getContentState();
  const sheetData = savingModel.toSheet();

  try {
    setStatus(statusBar, 'Saving...', '');
    await saveManifest(org, site, savingModel.filePath, sheetData);
    savingModel.markClean(savedState);
    if (model !== savingModel) return true;
    model.notify();
    setStatus(statusBar, model.dirty ? 'Unsaved changes' : 'Saved', model.dirty ? 'unsaved' : 'saved');
    return true;
  } catch (err) {
    setStatus(statusBar, `Save failed: ${err.message}`, 'unsaved');
    return false;
  }
}

function validateConsentType() {
  if (CONSENT_TYPES.includes(model.info.consentType)) return true;
  setStatus(statusBar, 'Consent Type is required.', 'unsaved');
  showToast('error', 'Choose a consent type before saving.');
  return false;
}

async function handleSave() {
  if (!validateConsentType()) return false;
  showToast('progress', 'Saving…');
  const ok = await saveModel();
  if (ok) {
    showToast('success', 'Manifest saved');
  } else {
    showToast('error', 'Save failed');
  }
  return ok;
}

async function handleMigrate() {
  const ok = await handleSave();
  if (ok) {
    model.isLegacyFormat = false;
    model.notify();
    showToast('success', 'Manifest migrated to the current schema');
  }
}

async function handlePreview() {
  if (!model.filePath) {
    // eslint-disable-next-line no-alert
    alert('Please save the manifest first.');
    return;
  }
  if (!validateConsentType() || !(await saveModel())) return;
  const { org, site } = getOrgSite();
  setButtonLoading(previewBtn, true, 'Previewing…');
  setStatus(statusBar, 'Generating preview…', '');
  showToast('progress', 'Generating preview…');
  try {
    await previewManifest(org, site, model.filePath);
    const sheetPath = model.filePath.endsWith('.json') ? model.filePath : `${model.filePath}.json`;
    const url = `https://main--${site}--${org}.aem.page/${sheetPath}`;
    setStatus(statusBar, 'Preview ready', 'saved');
    showToast('success', 'Preview generated', { url });
  } catch (err) {
    setStatus(statusBar, `Preview failed: ${err.message}`, 'unsaved');
    showToast('error', 'Preview failed', { detail: err.message });
  } finally {
    setButtonLoading(previewBtn, false);
  }
}

async function handlePublish() {
  if (!model.filePath) {
    // eslint-disable-next-line no-alert
    alert('Please save the manifest first.');
    return;
  }
  if (!validateConsentType() || !(await saveModel())) return;
  const { org, site } = getOrgSite();
  setButtonLoading(publishBtn, true, 'Publishing…');
  setStatus(statusBar, 'Publishing…', '');
  showToast('progress', 'Publishing…');
  try {
    await publishManifest(org, site, model.filePath);
    const sheetPath = model.filePath.endsWith('.json') ? model.filePath : `${model.filePath}.json`;
    const url = `https://main--${site}--${org}.aem.live/${sheetPath}`;
    setStatus(statusBar, 'Published', 'saved');
    showToast('success', 'Published to live', { url });
  } catch (err) {
    setStatus(statusBar, `Publish failed: ${err.message}`, 'unsaved');
    showToast('error', 'Publish failed', { detail: err.message });
  } finally {
    setButtonLoading(publishBtn, false);
  }
}

function handleNew(prefillPath = '') {
  // eslint-disable-next-line no-restricted-globals, no-alert
  if (model.dirty && !confirm('Discard unsaved changes?')) return;
  showNewManifestDialog(prefillPath, (filePath) => {
    model = ManifestModel.createNew();
    model.filePath = filePath;
    renderEditor();
  });
}

function handleClose() {
  // eslint-disable-next-line no-restricted-globals, no-alert
  if (model.dirty && !confirm('Discard unsaved changes?')) return;
  model = ManifestModel.createNew();
  showFileBrowser();
}

async function handleOpen(path) {
  const { org, site } = getOrgSite();
  try {
    const data = await openManifest(org, site, path);
    model = new ManifestModel();
    model.filePath = path;
    if (data) model.fromSheet(data);
    renderEditor();
  } catch (err) {
    // eslint-disable-next-line no-alert
    alert(`Could not open file: ${err.message}`);
  }
}

function switchTab(tabId) {
  Object.keys(tabs).forEach((id) => {
    const tabEl = tabs[id]?.el || tabs[id];
    if (tabEl) tabEl.style.display = id === tabId ? '' : 'none';
  });
}

function handleEditorKeydown(event) {
  tabs.experiences?.handleHistoryKeydown(event);
}

/* ---- Render ---- */

function renderEditor() {
  appContainer.innerHTML = '';

  // Derive folder from current file path for the toolbar "+ New" button
  const currentFolder = model.filePath
    ? model.filePath.slice(0, model.filePath.lastIndexOf('/'))
    : '';

  ({ previewBtn, publishBtn } = renderToolbar(appContainer, {
    onSave: handleSave,
    onPreview: handlePreview,
    onPublish: handlePublish,
    onNew: () => handleNew(currentFolder),
    onClose: handleClose,
    onMigrate: handleMigrate,
    model,
  }));

  renderTabNav(appContainer, switchTab);

  const experiencesTab = renderExperiencesTab(appContainer, model);
  const placeholdersResult = renderPlaceholdersTab(appContainer, model);

  tabs = {
    experiences: experiencesTab,
    placeholders: placeholdersResult,
  };

  // Hide non-active tabs
  switchTab('experiences');

  statusBar = renderStatusBar(appContainer, model);
}

export async function initApp(container, sdkData) {
  sdk = sdkData;
  appContainer = container;
  document.removeEventListener('keydown', handleEditorKeydown);
  document.addEventListener('keydown', handleEditorKeydown);
  setToken(sdk.token);

  // Load extra dropdown actions from the DA config sheet (additive; failures
  // resolve to [] and the tool falls back to the built-in action list). Any
  // unexpected throw here must still let the file browser render below —
  // a missing or broken config sheet must never break the tool.
  let configRows = [];
  try {
    const { org, site } = getOrgSite();
    configRows = await fetchActionsConfig(org, site);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('MEP: actions config load failed', e);
  }
  setExtendedActions(configRows);

  // Check URL for a direct file path to auto-open
  const urlParams = new URLSearchParams(window.location.search);
  const openPath = urlParams.get('path');
  if (openPath) {
    handleOpen(openPath);
  } else {
    showFileBrowser();
  }
}

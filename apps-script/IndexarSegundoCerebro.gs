/**
 * Instruções rápidas (5 passos):
 * 1. Abra uma planilha Google Sheets (ou crie uma nova) e acesse Extensões -> Apps Script.
 * 2. Cole este código e substitua DRIVE_FOLDER_ID pelo ID da pasta do Drive onde estão os arquivos SKELD_*.md.
 * 3. Salve o projeto e selecione a função gerarIndiceSkeldNoDrive no menu superior.
 * 4. Clique em Executar e conceda apenas a permissão de leitura solicitada.
 * 5. Confira a aba "SKELD_INDICE_DRIVE" gerada com os links diretos reais para cada nota no Drive.
 */
const DRIVE_FOLDER_ID = 'COLE_AQUI_O_ID_DA_PASTA_DO_DRIVE';
const SHEET_NAME = 'SKELD_INDICE_DRIVE';

/**
 * Script estritamente SOMENTE LEITURA no Google Drive:
 * lista arquivos SKELD_*.md na pasta informada e preenche o mapa de links no Google Sheets.
 */
function gerarIndiceSkeldNoDrive() {
  if (!DRIVE_FOLDER_ID || DRIVE_FOLDER_ID === 'COLE_AQUI_O_ID_DA_PASTA_DO_DRIVE') {
    throw new Error('Defina DRIVE_FOLDER_ID no topo do script antes de executar.');
  }

  const folder = DriveApp.getFolderById(DRIVE_FOLDER_ID);
  const files = folder.getFiles();
  const rows = [];

  while (files.hasNext()) {
    const file = files.next();
    const name = file.getName();
    if (/^SKELD_.*\.md$/i.test(name)) {
      const id = name.replace(/\.md$/i, '');
      rows.push([
        id,
        name,
        file.getUrl(),
        Utilities.formatDate(file.getLastUpdated(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss'),
      ]);
    }
  }

  rows.sort(function (a, b) {
    return a[0].localeCompare(b[0]);
  });

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }
  sheet.clearContents();

  const header = [['id', 'file_name', 'drive_url', 'last_modified']];
  sheet.getRange(1, 1, 1, 4).setValues(header).setFontWeight('bold');
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, 4).setValues(rows);
  }
  sheet.autoResizeColumns(1, 4);
}

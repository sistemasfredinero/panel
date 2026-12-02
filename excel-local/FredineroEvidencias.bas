Attribute VB_Name = "FredineroEvidencias"
Option Explicit

' Desktop Excel for Windows. No network, shell, WinAPI or embedded pictures.
' Reserved shape namespace; only these shapes on Evidencias are removed.
Private Const SHAPE_PREFIX As String = "FredineroEvidence_"
Private Const MAX_PICTURES As Long = 3
Private Const PHOTO_ROW_HEIGHT As Double = 126
Private Const PADDING As Double = 5
Private Const REPARSE_ATTRIBUTE As Long = 1024

Public Sub MostrarEvidenciasLocales()
    RefreshEvidence False
End Sub

Public Sub Auto_Open()
    ' Invalid reports and all automatic errors stay silent.
    RefreshEvidence True
End Sub

Public Sub OcultarEvidenciasLocales()
    Dim ws As Worksheet
    Dim reason As String
    Dim lastRow As Long, r As Long
    Dim oldScreen As Boolean, oldEvents As Boolean
    Dim oldStatus As Variant, stateSaved As Boolean
    Dim message As String

    On Error GoTo Failed
    If Not ValidReport(ws, lastRow, reason) Then
        MsgBox reason, vbExclamation, "Evidencias locales"
        Exit Sub
    End If
    oldScreen = Application.ScreenUpdating
    oldEvents = Application.EnableEvents
    oldStatus = Application.StatusBar
    stateSaved = True
    Application.ScreenUpdating = False
    Application.EnableEvents = False
    RemoveOwnedShapes ws
    For r = 2 To lastRow
        ws.Cells(r, 7).Value2 = "Miniaturas ocultas. Ejecute MostrarEvidenciasLocales."
        ws.Cells(r, 8).Value2 = "Vista local oculta; no se incrustan fotos."
    Next r
    GoTo Finished
Failed:
    message = "No se pudo ocultar la vista local: " & Err.Description
Finished:
    On Error Resume Next
    If stateSaved Then
        Application.StatusBar = oldStatus
        Application.EnableEvents = oldEvents
        Application.ScreenUpdating = oldScreen
    End If
    On Error GoTo 0
    If Len(message) > 0 Then MsgBox message, vbExclamation, "Evidencias locales"
End Sub

Private Sub RefreshEvidence(ByVal automatic As Boolean)
    Dim ws As Worksheet, lastRow As Long
    Dim fso As Object, ids As Object, counts As Object, photos As Object
    Dim folder As String, reason As String, id As String
    Dim r As Long, i As Long, total As Long, shown As Long
    Dim created As Long, failedPictures As Long, ignored As Long
    Dim chosen As Collection, cell As Range
    Dim oldScreen As Boolean, oldEvents As Boolean
    Dim oldStatus As Variant, stateSaved As Boolean, changedShapes As Boolean
    Dim message As String, fatal As Boolean

    On Error GoTo Failed
    If Not ValidReport(ws, lastRow, reason) Then
        message = reason
        GoTo Finished
    End If
    Set fso = CreateObject("Scripting.FileSystemObject")
    folder = ThisWorkbook.Path
    If Not SafeLocalFolder(folder, fso, reason) Then
        message = reason
        GoTo Finished
    End If
    If Not SafeDirectFile(ThisWorkbook.FullName, fso) Then
        message = "Libro no permitido: enlace simbolico o archivo inaccesible."
        GoTo Finished
    End If

    Set ids = CreateObject("Scripting.Dictionary")
    Set counts = CreateObject("Scripting.Dictionary")
    Set photos = CreateObject("Scripting.Dictionary")
    ids.CompareMode = vbBinaryCompare
    counts.CompareMode = vbBinaryCompare
    photos.CompareMode = vbBinaryCompare
    For r = 2 To lastRow
        id = RowId(ws, r)
        If SafeId(id) Then
            If Not ids.Exists(id) Then ids.Add id, True
        End If
    Next r

    oldScreen = Application.ScreenUpdating
    oldEvents = Application.EnableEvents
    oldStatus = Application.StatusBar
    stateSaved = True
    Application.ScreenUpdating = False
    Application.EnableEvents = False
    Application.StatusBar = "Indexando fotos locales, una sola lectura de la carpeta..."

    ' One Dir enumeration for the whole refresh, never one scan per row.
    BuildPhotoIndex folder, fso, ids, counts, photos, ignored
    RemoveOwnedShapes ws
    changedShapes = True

    For r = 2 To lastRow
        id = RowId(ws, r)
        If Not SafeId(id) Then
            ws.Cells(r, 7).Value2 = "Sin miniaturas: ID vacio o inseguro."
            ws.Cells(r, 8).Value2 = "ID invalido; use solo A-Z, a-z, 0-9, _ y -."
        ElseIf Not counts.Exists(id) Then
            ws.Cells(r, 7).Value2 = "Sin fotos locales para este ID completo."
            ws.Cells(r, 8).Value2 = "No encontrada. Extraiga las fotos junto al libro y refresque."
        Else
            total = CLng(counts.Item(id))
            If ws.Rows(r).Hidden Then
                ws.Cells(r, 7).Value2 = "Fotos locales: " & CStr(total) & ". Fila oculta; refresque al mostrarla."
                ws.Cells(r, 8).Value2 = "Sin miniaturas en filas ocultas. Total: " & CStr(total) & "."
            Else
                Set cell = ws.Cells(r, 7)
                If cell.EntireRow.RowHeight < PHOTO_ROW_HEIGHT Then
                    cell.EntireRow.RowHeight = PHOTO_ROW_HEIGHT
                End If
                Set chosen = photos.Item(id)
                shown = 0
                For i = 1 To chosen.Count
                    If AddLinkedPicture(ws, cell, JoinPath(folder, CStr(chosen(i))), _
                                        id, i, chosen.Count) Then
                        shown = shown + 1
                        created = created + 1
                    Else
                        failedPictures = failedPictures + 1
                    End If
                Next i
                If shown > 0 Then
                    ws.Cells(r, 7).Value2 = "Fotos locales enlazadas (" & CStr(shown) & "/" & CStr(total) & ")."
                Else
                    ws.Cells(r, 7).Value2 = "Fotos encontradas, pero Excel no pudo mostrarlas."
                End If
                ws.Cells(r, 8).Value2 = "Mostradas: " & CStr(shown) & "; total local: " & CStr(total) & "."
                If total > MAX_PICTURES Then
                    ws.Cells(r, 8).Value2 = ws.Cells(r, 8).Value2 & " Limite: 3 por fila para reducir memoria."
                End If
                If shown < chosen.Count Then
                    ws.Cells(r, 8).Value2 = ws.Cells(r, 8).Value2 & " Hay fotos no legibles o espacio insuficiente en G."
                End If
            End If
        End If
    Next r
    message = "Vista local actualizada: " & CStr(created) & " miniaturas enlazadas." & vbCrLf & _
              "Fotos seleccionadas no mostradas: " & CStr(failedPictures) & "." & vbCrLf & _
              "Archivos de imagen ignorados: " & CStr(ignored) & "." & vbCrLf & _
              "Tras filtrar, ordenar o mover archivos, ejecute de nuevo MostrarEvidenciasLocales."
    GoTo Finished
Failed:
    fatal = True
    message = "No se pudo actualizar la vista local: " & Err.Description
Finished:
    On Error Resume Next
    If fatal And changedShapes Then
        RemoveOwnedShapes ws
        For r = 2 To lastRow
            ws.Cells(r, 7).Value2 = "Vista local incompleta; vuelva a ejecutar MostrarEvidenciasLocales."
            ws.Cells(r, 8).Value2 = "Error al actualizar; no se incrustaron fotos."
        Next r
    End If
    If stateSaved Then
        Application.StatusBar = oldStatus
        Application.EnableEvents = oldEvents
        Application.ScreenUpdating = oldScreen
    End If
    On Error GoTo 0
    If Not automatic And Len(message) > 0 Then
        MsgBox message, vbInformation, "Evidencias locales"
    End If
End Sub

Private Function ValidReport(ByRef ws As Worksheet, ByRef lastRow As Long, _
                             ByRef reason As String) As Boolean
    Dim records As Worksheet, expected As Variant
    Dim c As Long, r As Long, n As Long
    On Error GoTo Invalid
    Set ws = ThisWorkbook.Worksheets("Evidencias")
    Set records = ThisWorkbook.Worksheets("Registros")
    If IsError(records.Cells(1, 1).Value2) Then GoTo Invalid
    If Len(CStr(records.Cells(1, 1).Value2)) = 0 Then GoTo Invalid
    expected = Array("ID de actividad", "Plaza", "Nombre de usuario", "Tipo", _
                     "Gesti" & ChrW(243) & "n", "Fecha", _
                     "Evidencia fotogr" & ChrW(225) & "fica", "Estado de evidencia")
    For c = 1 To 8
        If IsError(ws.Cells(1, c).Value2) Then GoTo Invalid
        If StrComp(CStr(ws.Cells(1, c).Value2), CStr(expected(c - 1)), vbBinaryCompare) <> 0 Then GoTo Invalid
    Next c
    If ws.ProtectContents Or ws.ProtectDrawingObjects Then
        reason = "La hoja Evidencias debe estar sin proteccion para actualizar G/H y las miniaturas."
        Exit Function
    End If
    lastRow = 1
    ' G/H may contain prior messages, so only report data A:F define the end.
    For c = 1 To 6
        n = ws.Cells(ws.Rows.Count, c).End(xlUp).Row
        If n > lastRow Then lastRow = n
    Next c
    For r = 2 To lastRow
        If ws.Cells(r, 7).MergeCells Or ws.Cells(r, 8).MergeCells Then
            reason = "G/H deben tener celdas sin combinar. No se modifico la vista local."
            Exit Function
        End If
    Next r
    ValidReport = True
    Exit Function
Invalid:
    reason = "Reporte no valido: se requieren Registros con encabezado y Evidencias con sus ocho encabezados exactos."
End Function

Private Function RowId(ByVal ws As Worksheet, ByVal rowNumber As Long) As String
    If Not IsError(ws.Cells(rowNumber, 1).Value2) Then
        RowId = CStr(ws.Cells(rowNumber, 1).Value2)
    End If
End Function

Private Function SafeId(ByVal value As String) As Boolean
    Dim i As Long, code As Long
    If Len(value) = 0 Or Len(value) > 160 Then Exit Function
    For i = 1 To Len(value)
        code = AscW(Mid$(value, i, 1))
        If Not ((code >= 48 And code <= 57) Or (code >= 65 And code <= 90) Or _
                (code >= 97 And code <= 122) Or code = 95 Or code = 45) Then Exit Function
    Next i
    SafeId = True
End Function

Private Function SafeLocalFolder(ByVal folder As String, ByVal fso As Object, _
                                 ByRef reason As String) As Boolean
    Dim drive As Object, parts As Variant, part As Variant
    Dim current As String, tail As String
    Dim i As Long, code As Long
    On Error GoTo Rejected
    ' A drive-letter absolute path only: no UNC, URL, device path or traversal.
    If Len(folder) < 3 Then GoTo Rejected
    code = AscW(UCase$(Left$(folder, 1)))
    If code < 65 Or code > 90 Then GoTo Rejected
    If Mid$(folder, 2, 2) <> ":\" Then GoTo Rejected
    If InStr(3, folder, ":", vbBinaryCompare) > 0 Then GoTo Rejected
    For i = 1 To Len(folder)
        code = AscW(Mid$(folder, i, 1))
        If code >= 0 And code < 32 Then GoTo Rejected
    Next i
    If InStr(folder, "/") > 0 Or InStr(folder, "?") > 0 Or InStr(folder, "*") > 0 Then GoTo Rejected
    If InStr(folder, "<") > 0 Or InStr(folder, ">") > 0 Or InStr(folder, "|") > 0 Then GoTo Rejected
    If InStr(folder, Chr$(34)) > 0 Then GoTo Rejected
    Set drive = fso.GetDrive(Left$(folder, 2))
    ' FSO DriveType 1 = removable, 2 = fixed; 3 (network) is never accepted.
    If drive.DriveType <> 1 And drive.DriveType <> 2 Then GoTo Rejected
    If Not drive.IsReady Then GoTo Rejected
    current = Left$(folder, 3)
    If (CLng(fso.GetFolder(current).Attributes) And REPARSE_ATTRIBUTE) <> 0 Then GoTo Rejected
    tail = Mid$(folder, 4)
    If Len(tail) > 0 Then
        parts = Split(tail, "\")
        For Each part In parts
            If Len(CStr(part)) = 0 Then GoTo Rejected
            If CStr(part) = "." Or CStr(part) = ".." Then GoTo Rejected
            If Right$(CStr(part), 1) = "." Or Right$(CStr(part), 1) = " " Then GoTo Rejected
            current = JoinPath(current, CStr(part))
            If (CLng(fso.GetFolder(current).Attributes) And REPARSE_ATTRIBUTE) <> 0 Then GoTo Rejected
        Next part
    End If
    SafeLocalFolder = True
    Exit Function
Rejected:
    reason = "Guarde libro y fotos en una carpeta local normal (por ejemplo C:\Fredinero\Reporte). " & _
             "No se admiten rutas de red/UNC/URL, enlaces simbolicos ni rutas relativas."
End Function

Private Function SafeDirectFile(ByVal fullPath As String, ByVal fso As Object) As Boolean
    Dim file As Object
    On Error GoTo Rejected
    Set file = fso.GetFile(fullPath)
    If (CLng(file.Attributes) And REPARSE_ATTRIBUTE) <> 0 Then Exit Function
    SafeDirectFile = True
Rejected:
End Function

Private Sub BuildPhotoIndex(ByVal folder As String, ByVal fso As Object, _
                            ByVal ids As Object, ByVal counts As Object, _
                            ByVal photos As Object, ByRef ignored As Long)
    Dim name As String, fullPath As String, id As String, dot As Long
    Dim extension As String, attributes As Long
    ' All files directly in this folder, including hidden/read-only files.
    ' Helpers below never call Dir, which would reset this enumeration.
    name = Dir$(JoinPath(folder, "*"), vbReadOnly Or vbHidden Or vbSystem Or vbDirectory Or vbArchive)
    Do While Len(name) > 0
        dot = InStrRev(name, ".")
        If dot > 0 Then
            extension = LCase$(Mid$(name, dot + 1))
            Select Case extension
                Case "jpg"
                    fullPath = JoinPath(folder, name)
                    attributes = GetAttr(fullPath)
                    If (attributes And vbDirectory) = 0 Then
                        id = IdFromFileName(Left$(name, dot - 1), ids)
                        If Len(id) > 0 Then
                            If SafeDirectFile(fullPath, fso) Then
                                IndexPhoto id, name, counts, photos
                            Else
                                ignored = ignored + 1
                            End If
                        Else
                            ignored = ignored + 1
                        End If
                    End If
            End Select
        End If
        name = Dir$()
    Loop
End Sub

Private Function IdFromFileName(ByVal stem As String, ByVal ids As Object) As String
    Dim parts As Variant, id As String
    ' Exact new export contract; ~ cannot occur in an ID or photo key.
    ' Do NOT match old suffix-six or double-underscore filenames.
    parts = Split(stem, "~")
    If UBound(parts) <> 2 Then Exit Function
    If StrComp(CStr(parts(0)), "evidencia", vbBinaryCompare) <> 0 Then Exit Function
    id = CStr(parts(1))
    If Not SafeId(id) Then Exit Function
    If Not SafePhotoKey(CStr(parts(2))) Then Exit Function
    If ids.Exists(id) Then IdFromFileName = id
End Function

Private Function SafePhotoKey(ByVal value As String) As Boolean
    Dim i As Long, code As Long
    If Len(value) < 8 Then Exit Function
    If StrComp(Right$(value, 7), "_base64", vbBinaryCompare) <> 0 Then Exit Function
    For i = 1 To Len(value) - 7
        code = AscW(Mid$(value, i, 1))
        If Not ((code >= 48 And code <= 57) Or (code >= 65 And code <= 90) Or _
                (code >= 97 And code <= 122) Or code = 95) Then Exit Function
    Next i
    SafePhotoKey = True
End Function

Private Sub IndexPhoto(ByVal id As String, ByVal name As String, _
                       ByVal counts As Object, ByVal photos As Object)
    Dim chosen As Collection, i As Long, inserted As Boolean
    If Not counts.Exists(id) Then
        counts.Add id, CLng(0)
        Set chosen = New Collection
        photos.Add id, chosen
    Else
        Set chosen = photos.Item(id)
    End If
    counts.Item(id) = CLng(counts.Item(id)) + 1
    ' Retain only the first three names in binary order, regardless of Dir order.
    For i = 1 To chosen.Count
        If StrComp(name, CStr(chosen(i)), vbBinaryCompare) < 0 Then
            chosen.Add Item:=name, Before:=i
            inserted = True
            Exit For
        End If
    Next i
    If Not inserted Then chosen.Add name
    If chosen.Count > MAX_PICTURES Then chosen.Remove chosen.Count
End Sub

Private Function AddLinkedPicture(ByVal ws As Worksheet, ByVal cell As Range, _
                                  ByVal fullPath As String, ByVal id As String, _
                                  ByVal slot As Long, ByVal slots As Long) As Boolean
    Dim picture As Shape, availableWidth As Double, availableHeight As Double
    Dim slotWidth As Double
    On Error GoTo Failed
    slotWidth = cell.Width / slots
    availableWidth = slotWidth - (2 * PADDING)
    availableHeight = cell.Height - (2 * PADDING)
    If availableWidth < 4 Or availableHeight < 4 Then Exit Function
    Set picture = ws.Shapes.AddPicture(Filename:=fullPath, LinkToFile:=msoTrue, _
                                      SaveWithDocument:=msoFalse, Left:=cell.Left, _
                                      Top:=cell.Top, Width:=-1, Height:=-1)
    picture.Name = SHAPE_PREFIX & CStr(cell.Row) & "_" & CStr(slot)
    picture.LockAspectRatio = msoTrue
    picture.Width = availableWidth
    If picture.Height > availableHeight Then picture.Height = availableHeight
    picture.Left = cell.Left + ((slot - 1) * slotWidth) + ((slotWidth - picture.Width) / 2)
    picture.Top = cell.Top + ((cell.Height - picture.Height) / 2)
    picture.Placement = xlMoveAndSize
    picture.AlternativeText = "Evidencia local. ID completo: " & id & ". Archivo: " & fullPath
    AddLinkedPicture = True
    Exit Function
Failed:
    On Error Resume Next
    If Not picture Is Nothing Then picture.Delete
End Function

Private Sub RemoveOwnedShapes(ByVal ws As Worksheet)
    Dim i As Long
    For i = ws.Shapes.Count To 1 Step -1
        If StrComp(Left$(ws.Shapes(i).Name, Len(SHAPE_PREFIX)), SHAPE_PREFIX, vbBinaryCompare) = 0 Then
            ws.Shapes(i).Delete
        End If
    Next i
End Sub

Private Function JoinPath(ByVal folder As String, ByVal name As String) As String
    If Right$(folder, 1) = "\" Then
        JoinPath = folder & name
    Else
        JoinPath = folder & "\" & name
    End If
End Function

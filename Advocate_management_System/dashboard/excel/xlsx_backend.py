# ACMS - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Workbook access through openpyxl, used when the workbook is NOT open in Excel.
Changes are only saved when the whole operation succeeds, so a failure leaves the file untouched."""
import os
from copy import copy
from datetime import datetime, date
from openpyxl import load_workbook
from openpyxl.utils import get_column_letter, range_boundaries
from openpyxl.worksheet.table import TableColumn
from ..utils import trim_rows

class XlsxSheet:
    def __init__(self,ws):self.ws=ws; self.rows=trim_rows(ws.iter_rows(values_only=True))
    def set(self,r,c,v):
        x=self.ws.cell(r,c); x.value=v
        if isinstance(v,str) and x.data_type=='f':x.data_type='s'  # store text like "=..." literally, never as a formula
        if isinstance(v,datetime) and x.number_format=='General':x.number_format='dd-mmm-yyyy hh:mm'
        elif isinstance(v,date) and not isinstance(v,datetime) and x.number_format=='General':x.number_format='dd-mmm-yyyy'
    def add_column(self,hr,c,name,width):
        ws=self.ws; h=ws.cell(hr,c); h.value=name
        if c>1:h._style=copy(ws.cell(hr,c-1)._style)
        ws.column_dimensions[get_column_letter(c)].width=width
        for tab in ws.tables.values():
            c1,r1,c2,r2=range_boundaries(tab.ref)
            if r1==hr and c2==c-1:
                tab.ref=f'{get_column_letter(c1)}{r1}:{get_column_letter(c)}{r2}'
                if tab.autoFilter is not None:tab.autoFilter.ref=tab.ref
                tab.tableColumns.append(TableColumn(id=max([t.id for t in tab.tableColumns] or [0])+1,name=name))
    def prepare_new_row(self,r,src,last_col,hr):
        ws=self.ws
        if src!=r:
            for c in range(1,last_col+1):
                ws.cell(r,c)._style=copy(ws.cell(src,c)._style); ws.cell(r,c).number_format=ws.cell(src,c).number_format
        for tab in ws.tables.values():
            c1,r1,c2,r2=range_boundaries(tab.ref)
            if r1==hr and r>r2:tab.ref=f'{get_column_letter(c1)}{r1}:{get_column_letter(c2)}{r}'

class XlsxBook:
    def __init__(self,path,write):
        self.path=path; self.wb=load_workbook(path,read_only=not write,data_only=False)
    @property
    def sheetnames(self):return self.wb.sheetnames
    def has_sheet(self,name):return name in self.wb.sheetnames
    def rows(self,name,max_row=None):return trim_rows(self.wb[name].iter_rows(max_row=max_row,values_only=True))
    def sheet(self,name):return XlsxSheet(self.wb[name])
    def add_sheet(self,name,headers,widths=None):
        """New worksheet with a styled header row (row 1); returns its XlsxSheet."""
        from openpyxl.styles import Font, PatternFill, Alignment
        ws=self.wb.create_sheet(name); font=Font(bold=True,color='FFFFFF'); fill=PatternFill('solid',fgColor='17365D')
        for c,h in enumerate(headers,1):
            x=ws.cell(1,c,h); x.font=font; x.fill=fill; x.alignment=Alignment(vertical='center',wrap_text=True)
            ws.column_dimensions[get_column_letter(c)].width=(widths or {}).get(h,16)
        ws.freeze_panes='B2'
        return XlsxSheet(ws)
    def save(self):
        tmp=self.path+'.dashboard.tmp.xlsx'
        try:self.wb.save(tmp); os.replace(tmp,self.path)
        finally:
            if os.path.exists(tmp):os.remove(tmp)
    def close(self):self.wb.close()

"""Maintained offline ZIP implementation. Hosted acquisition belongs to Ferry."""
import base64
import json
import pathlib
import stat
import sys
import unicodedata
import zipfile


def safe_name(name, directory=False):
    value = name[:-1] if directory and name.endswith('/') else name
    if (not value or value.startswith('/') or '\\' in value or ':' in value
            or any(ord(c) < 32 or ord(c) == 127 for c in value)
            or any(p in ('', '.', '..') for p in value.split('/'))):
        raise ValueError('Unsafe ZIP path: ' + name)
    return value


def read_archive(path, budgets):
    result, names, directories = {}, set(), set()
    total = 0
    with zipfile.ZipFile(path) as archive:
        for entry in archive.infolist():
            directory = entry.is_dir()
            name = safe_name(entry.filename, directory)
            canonical = unicodedata.normalize('NFC', name).casefold()
            if canonical in names:
                raise ValueError('Duplicate ZIP path: ' + name)
            names.add(canonical)
            if entry.flag_bits & 1 or entry.compress_type not in (0, 8):
                raise ValueError('Unsupported ZIP encryption/compression')
            kind = stat.S_IFMT(entry.external_attr >> 16)
            if kind not in (0, stat.S_IFREG, stat.S_IFDIR):
                raise ValueError('Unsupported ZIP special file')
            if directory:
                if entry.file_size:
                    raise ValueError('ZIP directory has content')
                directories.add(canonical)
                continue
            if 'entry' in budgets and entry.file_size > budgets['entry']:
                raise ValueError('ZIP entry exceeds caller budget')
            total += entry.file_size
            if 'expanded' in budgets and total > budgets['expanded']:
                raise ValueError('ZIP expansion exceeds caller budget')
            content = archive.read(entry)  # zipfile independently verifies CRC.
            if len(content) != entry.file_size:
                raise ValueError('ZIP entry length mismatch')
            result[entry.filename] = base64.b64encode(content).decode('ascii')
        regular = names - directories
        for name in names:
            parts = name.split('/')
            if any('/'.join(parts[:i]) in regular for i in range(1, len(parts))):
                raise ValueError('ZIP file/directory collision')
        if 'entries' in budgets and len(names) > budgets['entries']:
            raise ValueError('ZIP entry count exceeds caller budget')
    return result


def main():
    request_path, output_path = map(pathlib.Path, sys.argv[1:])
    request = json.loads(request_path.read_text(encoding='utf-8'))
    if request['operation'] == 'write':
        with zipfile.ZipFile(output_path, 'w', allowZip64=True) as archive:
            for name, content in request['files']:
                safe_name(name)
                info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                info.compress_type = request['method']
                info.create_system = 0
                info.external_attr = 0x20
                info._compresslevel = 6 if request['method'] == 8 else None
                with archive.open(info, 'w', force_zip64=request.get('forceZip64', False)) as stream:
                    stream.write(base64.b64decode(content, validate=True))
        read_archive(output_path, {})
    else:
        archive_path = request_path.parent / 'input.zip'
        archive_path.write_bytes(base64.b64decode(request['bytes'], validate=True))
        budgets = request.get('budgets', {})
        if 'archive' in budgets and archive_path.stat().st_size > budgets['archive']:
            raise ValueError('ZIP exceeds caller archive budget')
        output_path.write_text(json.dumps(read_archive(archive_path, budgets)), encoding='utf-8')


if __name__ == '__main__':
    main()

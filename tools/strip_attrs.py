#!/usr/bin/env python3
"""去掉 class 文件里的 InnerClasses / NestHost / NestMembers 属性。

背景：本机只有 JDK 21，它为匿名内部类写出的 InnerClasses 项里 inner_name_index=0，
Android build-tools 34 的 d8 8.2 在这条路径上会 NPE；这几个属性只影响反射，
dex 运行不需要，构建前剥掉即可。
"""
import struct
import sys

DROP = ('InnerClasses', 'NestHost', 'NestMembers')


def strip_file(path):
    with open(path, 'rb') as handle:
        data = handle.read()
    out = build(data)
    if out != data:
        with open(path, 'wb') as handle:
            handle.write(out)
        return True
    return False


def build(data):
    if data[:4] != b'\xca\xfe\xba\xbe':
        raise ValueError('不是 class 文件：%r' % data[:4])
    pos = 8
    cp_count = struct.unpack_from('>H', data, pos)[0]
    pos += 2
    utf8 = {}
    for index in range(1, cp_count):
        tag = data[pos]
        if tag == 1:
            length = struct.unpack_from('>H', data, pos + 1)[0]
            utf8[index] = data[pos + 3:pos + 3 + length].decode('utf-8', 'replace')
            pos += 3 + length
        elif tag in (3, 4):
            pos += 5
        elif tag in (5, 6):
            pos += 9
            index += 2
        elif tag in (7, 8, 16, 19, 20):
            pos += 3
        elif tag in (9, 10, 11, 12, 17, 18):
            pos += 5
        elif tag == 15:
            pos += 4
        else:
            raise ValueError('未知常量池 tag %d' % tag)
    cp_end = pos

    head = bytearray(data[:cp_end])
    start = pos
    pos += 6                                   # access, this, super
    interfaces = struct.unpack_from('>H', data, pos)[0]
    pos += 2 + interfaces * 2
    head.extend(data[start:pos])

    out = bytearray(head)
    for _ in ('field', 'method'):
        count = struct.unpack_from('>H', data, pos)[0]
        pos += 2
        out.extend(struct.pack('>H', count))
        for _ in range(count):
            member_start = pos
            pos += 6                           # access, name, descriptor
            attrs = struct.unpack_from('>H', data, pos)[0]
            pos += 2
            out.extend(data[member_start:pos])
            pos, filtered = copy_attrs(data, pos, attrs, utf8)
            out.extend(struct.pack('>H', len(filtered)))
            out.extend(filtered)

    attrs = struct.unpack_from('>H', data, pos)[0]
    pos += 2
    pos, filtered = copy_attrs(data, pos, attrs, utf8)
    out.extend(struct.pack('>H', len(filtered)))
    out.extend(filtered)
    return bytes(out)


def copy_attrs(data, pos, count, utf8):
    kept = []
    for _ in range(count):
        name_idx = struct.unpack_from('>H', data, pos)[0]
        length = struct.unpack_from('>I', data, pos + 2)[0]
        payload_start = pos + 6
        payload = data[payload_start:payload_start + length]
        pos = payload_start + length
        if utf8.get(name_idx) in DROP:
            continue
        kept.append(struct.pack('>HI', name_idx, length) + payload)
    return pos, b''.join(kept)


if __name__ == '__main__':
    changed = 0
    for target in sys.argv[1:]:
        if strip_file(target):
            changed += 1
    print('stripped %d file(s)' % changed)

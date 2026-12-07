extends Control

@export_group("人物站位")
## 舞台格坐标。每组由主站位开始，依序分配给同阵营的参战者。
## 人数超过配置时，从主站位继续排布。
@export var ally_cells: Array[Vector2i] = []
@export var enemy_cells: Array[Vector2i] = []
## 同阵营角色统一使用双方主站位连线的朝向。
@export var align_side_facing := false

@export_group("舞台外观")
@export var use_stage_floor := false

@export_group("演出相机")
@export_range(-180.0, 180.0, 1.0) var camera_yaw_degrees := 45.0
@export_range(0.0, 80.0, 1.0) var camera_elevation_degrees := 24.0
## 提高相机焦点可让角色的脚点落在画面较低的位置。
@export var camera_focus_height := 0.0

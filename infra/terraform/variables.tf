variable "project_name" {
  type        = string
  default     = "inventory-order"
  description = "Resource name prefix"
}

variable "aws_region" {
  type        = string
  default     = "ap-south-1"
  description = "AWS region"
}

variable "image_tag" {
  type        = string
  default     = "latest"
  description = "Git commit SHA or image tag deployed to ECS"
}

variable "acm_certificate_arn" {
  type        = string
  description = "ACM certificate ARN for the HTTPS ALB listener"
}

variable "desired_count" {
  type        = number
  default     = 2
  description = "Desired Fargate task count per service (minimum 2 for high availability)"
}

variable "db_instance_class" {
  type        = string
  default     = "db.t4g.micro"
  description = "RDS MySQL instance class"
}

variable "db_name" {
  type    = string
  default = "inventory_db"
}

variable "db_username" {
  type    = string
  default = "inventory"
}
